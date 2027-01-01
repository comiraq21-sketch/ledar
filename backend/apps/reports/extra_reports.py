from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
from django.db.models import Sum
from django.utils import timezone
from apps.core.exceptions import PermissionDeniedError
from apps.core.permissions import membership_has_permission
from apps.inventory.models import Product, StockMovement
from apps.purchases.models import PurchaseInvoice, SupplierPayment
from apps.sales.models import CustomerReceipt, SalesInvoice, SalesInvoiceLine
from apps.tenants.models import Company, CompanyMembership, Currency
from apps.treasury.models import TreasuryVoucher
from apps.treasury.services import CashBankService

ZERO = Decimal("0.00")
TWO_PLACES = Decimal("0.01")


def _q2(val: Decimal) -> str:
    return str(val.quantize(TWO_PLACES, rounding=ROUND_HALF_UP))


def _assert_reports(membership: CompanyMembership) -> None:
    if not membership_has_permission(membership, "reports.view"):
        raise PermissionDeniedError(message="Not allowed to view reports.")


class ExtraReportsService:
    """
    4 additional executive reports in the unified LEDAR template:
    1) Item Movement Report
    2) Sales Breakdown (by Product, by Customer, by Sales Rep)
    3) Purchases by Supplier
    4) Cash Flow Report (by period)
    """

    @staticmethod
    def item_movement_report(
        *,
        company: Company,
        membership: CompanyMembership,
        product_id=None,
        warehouse_id=None,
        date_from: date | None = None,
        date_to: date | None = None,
        branch_ids: set | None = None,
    ) -> dict:
        _assert_reports(membership)
        qs = (
            StockMovement.objects.for_company(company)
            .select_related("product", "warehouse", "warehouse__branch", "document", "document__journal_entry")
            .order_by("movement_date", "created_at")
        )
        if product_id:
            qs = qs.filter(product_id=product_id)
        if warehouse_id:
            qs = qs.filter(warehouse_id=warehouse_id)
        if branch_ids is not None:
            qs = qs.filter(warehouse__branch_id__in=branch_ids)
        if date_from:
            qs = qs.filter(movement_date__gte=date_from)
        if date_to:
            qs = qs.filter(movement_date__lte=date_to)

        mvs = list(qs[:400])
        doc_nums = {
            (mv.document.document_number if mv.document_id else (mv.source_reference or "")).strip()
            for mv in mvs
        }
        doc_nums.discard("")
        sales_by_num = {
            s.invoice_number: str(s.id)
            for s in SalesInvoice.objects.for_company(company).filter(invoice_number__in=doc_nums)
        }
        purch_by_num = {
            p.invoice_number: str(p.id)
            for p in PurchaseInvoice.objects.for_company(company).filter(invoice_number__in=doc_nums)
        }

        running = ZERO
        total_in = ZERO
        total_out = ZERO
        total_in_val = ZERO
        total_out_val = ZERO
        rows = []
        for mv in mvs:
            qin = mv.quantity_in or ZERO
            qout = mv.quantity_out or ZERO
            running += qin - qout
            total_in += qin
            total_out += qout
            cost = mv.total_cost_iqd or ZERO
            if qin > ZERO:
                total_in_val += cost
            else:
                total_out_val += cost
            doc_num = mv.document.document_number if mv.document_id else (mv.source_reference or "—")
            target_type = None
            target_id = None
            if doc_num in sales_by_num:
                target_type = "sales_invoice"
                target_id = sales_by_num[doc_num]
            elif doc_num in purch_by_num:
                target_type = "purchase_invoice"
                target_id = purch_by_num[doc_num]
            elif mv.document_id and mv.document.journal_entry_id:
                target_type = "journal_entry"
                target_id = str(mv.document.journal_entry_id)

            rows.append(
                {
                    "id": str(mv.id),
                    "movement_date": mv.movement_date.isoformat(),
                    "product_id": str(mv.product_id),
                    "product_code": mv.product.code,
                    "product_name": mv.product.name,
                    "warehouse_name": mv.warehouse.name,
                    "branch_name": mv.warehouse.branch.name,
                    "movement_type": mv.movement_type,
                    "document_number": doc_num,
                    "target_type": target_type,
                    "target_id": target_id,
                    "quantity_in": _q2(qin),
                    "quantity_out": _q2(qout),
                    "running_qty": _q2(running),
                    "unit_cost_iqd": _q2(mv.unit_cost_iqd or ZERO),
                    "total_cost_iqd": _q2(cost),
                }
            )

        products_list = list(
            Product.objects.for_company(company)
            .filter(is_active=True)
            .order_by("name")
            .values("id", "code", "name")[:200]
        )
        return {
            "date_from": date_from.isoformat() if date_from else None,
            "date_to": date_to.isoformat() if date_to else None,
            "products": [{"id": str(p["id"]), "code": p["code"], "name": p["name"]} for p in products_list],
            "totals": {
                "count": len(rows),
                "total_in_qty": _q2(total_in),
                "total_out_qty": _q2(total_out),
                "net_qty": _q2(total_in - total_out),
                "total_in_value_iqd": _q2(total_in_val),
                "total_out_value_iqd": _q2(total_out_val),
            },
            "movements": rows,
        }

    @staticmethod
    def sales_breakdown_report(
        *,
        company: Company,
        membership: CompanyMembership,
        date_from: date | None = None,
        date_to: date | None = None,
        currency: str | None = None,
        branch_ids: set | None = None,
    ) -> dict:
        _assert_reports(membership)
        curr_filter = currency if currency in (Currency.IQD, Currency.USD) else "ALL"
        inv_qs = (
            SalesInvoice.objects.for_company(company)
            .exclude(status__in=[SalesInvoice.Status.DRAFT, SalesInvoice.Status.CANCELLED])
            .select_related("branch")
        )
        if branch_ids is not None:
            inv_qs = inv_qs.filter(branch_id__in=branch_ids)
        if date_from:
            inv_qs = inv_qs.filter(invoice_date__gte=date_from)
        if date_to:
            inv_qs = inv_qs.filter(invoice_date__lte=date_to)
        if curr_filter in (Currency.IQD, Currency.USD):
            inv_qs = inv_qs.filter(currency=curr_filter)

        by_customer: dict[str, dict] = {}
        by_rep: dict[str, dict] = {}
        total_sales_iqd = ZERO
        inv_ids = []
        for inv in inv_qs:
            inv_ids.append(inv.id)
            rate = inv.exchange_rate if inv.currency == Currency.USD else Decimal("1")
            amt_iqd = (inv.total_amount * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            paid_iqd = (inv.paid_amount * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            rem_iqd = (inv.remaining_amount * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            total_sales_iqd += amt_iqd

            cname = inv.customer_name or "عميل نقدي"
            c_ent = by_customer.setdefault(
                cname, {"name": cname, "count": 0, "total_iqd": ZERO, "paid_iqd": ZERO, "remaining_iqd": ZERO}
            )
            c_ent["count"] += 1
            c_ent["total_iqd"] += amt_iqd
            c_ent["paid_iqd"] += paid_iqd
            c_ent["remaining_iqd"] += rem_iqd

            rname = (inv.sales_rep_name or "").strip() or "مبيعات مباشرة"
            r_ent = by_rep.setdefault(rname, {"name": rname, "count": 0, "total_iqd": ZERO, "paid_iqd": ZERO})
            r_ent["count"] += 1
            r_ent["total_iqd"] += amt_iqd
            r_ent["paid_iqd"] += paid_iqd

        by_product: dict[str, dict] = {}
        if inv_ids:
            for ln in SalesInvoiceLine.objects.filter(invoice_id__in=inv_ids).select_related("product", "invoice"):
                rate = ln.invoice.exchange_rate if ln.invoice.currency == Currency.USD else Decimal("1")
                val_iqd = (ln.line_total * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
                pid = str(ln.product_id)
                p_ent = by_product.setdefault(
                    pid,
                    {
                        "product_id": pid,
                        "code": ln.product.code,
                        "name": ln.product.name,
                        "qty": ZERO,
                        "total_iqd": ZERO,
                    },
                )
                p_ent["qty"] += ln.quantity
                p_ent["total_iqd"] += val_iqd

        return {
            "date_from": date_from.isoformat() if date_from else None,
            "date_to": date_to.isoformat() if date_to else None,
            "totals": {
                "invoices_count": len(inv_ids),
                "total_sales_iqd": _q2(total_sales_iqd),
                "customers_count": len(by_customer),
                "products_count": len(by_product),
            },
            "by_product": sorted(
                [
                    {
                        "product_id": v["product_id"],
                        "code": v["code"],
                        "name": v["name"],
                        "qty": _q2(v["qty"]),
                        "total_iqd": _q2(v["total_iqd"]),
                    }
                    for v in by_product.values()
                ],
                key=lambda x: Decimal(x["total_iqd"]),
                reverse=True,
            ),
            "by_customer": sorted(
                [
                    {
                        "name": v["name"],
                        "count": v["count"],
                        "total_iqd": _q2(v["total_iqd"]),
                        "paid_iqd": _q2(v["paid_iqd"]),
                        "remaining_iqd": _q2(v["remaining_iqd"]),
                    }
                    for v in by_customer.values()
                ],
                key=lambda x: Decimal(x["total_iqd"]),
                reverse=True,
            ),
            "by_rep": sorted(
                [
                    {
                        "name": v["name"],
                        "count": v["count"],
                        "total_iqd": _q2(v["total_iqd"]),
                        "paid_iqd": _q2(v["paid_iqd"]),
                    }
                    for v in by_rep.values()
                ],
                key=lambda x: Decimal(x["total_iqd"]),
                reverse=True,
            ),
        }

    @staticmethod
    def purchases_by_supplier_report(
        *,
        company: Company,
        membership: CompanyMembership,
        date_from: date | None = None,
        date_to: date | None = None,
        currency: str | None = None,
        branch_ids: set | None = None,
    ) -> dict:
        _assert_reports(membership)
        curr_filter = currency if currency in (Currency.IQD, Currency.USD) else "ALL"
        qs = PurchaseInvoice.objects.for_company(company).exclude(
            status__in=[PurchaseInvoice.Status.DRAFT, PurchaseInvoice.Status.CANCELLED]
        )
        if branch_ids is not None:
            qs = qs.filter(branch_id__in=branch_ids)
        if date_from:
            qs = qs.filter(invoice_date__gte=date_from)
        if date_to:
            qs = qs.filter(invoice_date__lte=date_to)
        if curr_filter in (Currency.IQD, Currency.USD):
            qs = qs.filter(currency=curr_filter)

        by_sup: dict[str, dict] = {}
        tot_gross = ZERO
        tot_paid = ZERO
        tot_rem = ZERO
        for pinv in qs:
            rate = pinv.exchange_rate if pinv.currency == Currency.USD else Decimal("1")
            g = (pinv.total_amount * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            p = (pinv.paid_amount * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            r = (pinv.remaining_amount * rate).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)
            tot_gross += g
            tot_paid += p
            tot_rem += r
            sname = pinv.supplier_name or "مورد"
            ent = by_sup.setdefault(
                sname, {"supplier_name": sname, "count": 0, "gross_iqd": ZERO, "paid_iqd": ZERO, "remaining_iqd": ZERO}
            )
            ent["count"] += 1
            ent["gross_iqd"] += g
            ent["paid_iqd"] += p
            ent["remaining_iqd"] += r

        rows = sorted(
            [
                {
                    "supplier_name": v["supplier_name"],
                    "count": v["count"],
                    "gross_iqd": _q2(v["gross_iqd"]),
                    "paid_iqd": _q2(v["paid_iqd"]),
                    "remaining_iqd": _q2(v["remaining_iqd"]),
                }
                for v in by_sup.values()
            ],
            key=lambda x: Decimal(x["gross_iqd"]),
            reverse=True,
        )
        return {
            "date_from": date_from.isoformat() if date_from else None,
            "date_to": date_to.isoformat() if date_to else None,
            "totals": {
                "suppliers_count": len(rows),
                "gross_iqd": _q2(tot_gross),
                "paid_iqd": _q2(tot_paid),
                "remaining_iqd": _q2(tot_rem),
            },
            "suppliers": rows,
        }

    @staticmethod
    def cash_flow_report(
        *,
        company: Company,
        membership: CompanyMembership,
        date_from: date | None = None,
        date_to: date | None = None,
        branch_ids: set | None = None,
    ) -> dict:
        _assert_reports(membership)
        qs = CashBankService.allowed_accounts_qs(company=company, membership=membership).filter(currency=Currency.IQD)
        if branch_ids is not None:
            qs = qs.filter(branch_id__in=branch_ids)

        opening = ZERO
        inflows = ZERO
        outflows = ZERO
        for acc in qs:
            if date_from:
                pre = CashBankService.build_account_statement(
                    company=company,
                    membership=membership,
                    account=acc,
                    date_from=None,
                    date_to=date_from - timedelta(days=1),
                )
                opening += Decimal(pre["total_in"]) - Decimal(pre["total_out"])
            st = CashBankService.build_account_statement(
                company=company,
                membership=membership,
                account=acc,
                date_from=date_from,
                date_to=date_to,
            )
            inflows += Decimal(st["total_in"])
            outflows += Decimal(st["total_out"])

        # Categorized breakdown from posted vouchers & receipts/payments
        v_qs = TreasuryVoucher.objects.for_company(company).filter(status=TreasuryVoucher.Status.POSTED)
        rc_qs = CustomerReceipt.objects.for_company(company)
        sp_qs = SupplierPayment.objects.for_company(company)
        if branch_ids is not None:
            v_qs = v_qs.filter(branch_id__in=branch_ids)
            rc_qs = rc_qs.filter(branch_id__in=branch_ids)
            sp_qs = sp_qs.filter(branch_id__in=branch_ids)
        if date_from:
            v_qs = v_qs.filter(voucher_date__gte=date_from)
            rc_qs = rc_qs.filter(receipt_date__gte=date_from)
            sp_qs = sp_qs.filter(payment_date__gte=date_from)
        if date_to:
            v_qs = v_qs.filter(voucher_date__lte=date_to)
            rc_qs = rc_qs.filter(receipt_date__lte=date_to)
            sp_qs = sp_qs.filter(payment_date__lte=date_to)

        # Include manual cash operating expenses (GL 5103/5106 not already covered by TreasuryVoucher)
        from apps.accounting.models import JournalEntry, JournalLine
        tv_je_ids = set(v_qs.exclude(journal_entry_id__isnull=True).values_list("journal_entry_id", flat=True))
        manual_exp_qs = JournalLine.objects.filter(
            entry__company=company,
            entry__status=JournalEntry.Status.POSTED,
            account__system_code__in=["EXPENSES", "INVENTORY_VARIANCE"],
        ).exclude(entry_id__in=tv_je_ids)
        if branch_ids is not None:
            manual_exp_qs = manual_exp_qs.filter(entry__branch_id__in=branch_ids)
        if date_from:
            manual_exp_qs = manual_exp_qs.filter(entry__entry_date__gte=date_from)
        if date_to:
            manual_exp_qs = manual_exp_qs.filter(entry__entry_date__lte=date_to)
        manual_exp_agg = manual_exp_qs.aggregate(dr=Sum("debit_iqd"), cr=Sum("credit_iqd"))
        manual_exp_out = max(ZERO, (manual_exp_agg["dr"] or ZERO) - (manual_exp_agg["cr"] or ZERO))

        cust_in = rc_qs.aggregate(t=Sum("amount_iqd"))["t"] or ZERO
        other_in = v_qs.filter(voucher_type=TreasuryVoucher.VoucherType.RECEIPT).aggregate(t=Sum("amount_iqd"))["t"] or ZERO
        sup_out = sp_qs.aggregate(t=Sum("amount_iqd"))["t"] or ZERO
        exp_out = (v_qs.filter(voucher_type=TreasuryVoucher.VoucherType.EXPENSE).aggregate(t=Sum("amount_iqd"))["t"] or ZERO) + manual_exp_out
        other_out = v_qs.filter(voucher_type=TreasuryVoucher.VoucherType.PAYMENT).aggregate(t=Sum("amount_iqd"))["t"] or ZERO

        closing = opening + inflows - outflows
        return {
            "date_from": date_from.isoformat() if date_from else None,
            "date_to": date_to.isoformat() if date_to else None,
            "totals": {
                "opening_iqd": _q2(opening),
                "inflows_iqd": _q2(inflows),
                "outflows_iqd": _q2(outflows),
                "net_flow_iqd": _q2(inflows - outflows),
                "closing_iqd": _q2(closing),
            },
            "categories": [
                {"label": "تحصيلات ومقبوضات العملاء", "direction": "IN", "amount_iqd": _q2(cust_in)},
                {"label": "سندات قبض أخرى وإيداعات", "direction": "IN", "amount_iqd": _q2(other_in)},
                {"label": "مدفوعات الموردين", "direction": "OUT", "amount_iqd": _q2(sup_out)},
                {"label": "المصروفات التشغيلية", "direction": "OUT", "amount_iqd": _q2(exp_out)},
                {"label": "سندات صرف أخرى", "direction": "OUT", "amount_iqd": _q2(other_out)},
            ],
        }
