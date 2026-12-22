import os
from datetime import date
from decimal import Decimal
from pathlib import Path
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from apps.accounts.models import User
from apps.accounting.models import Account, JournalEntry, JournalLine
from apps.accounting.services import ChartOfAccountsService, JournalEntryService
from apps.audit.models import AuditLog
from apps.inventory.models import Category, InventoryDocument, Product, UnitOfMeasure
from apps.inventory.services import (
    InventoryMovementService,
    InventorySetupService,
    ProductService,
    WarehouseService,
)
from apps.sales.models import CustomerReceipt, PriceTier, SalesInvoice, SalesReturn
from apps.sales.services import (
    CustomerReceiptService,
    SalesInvoiceService,
    SalesReturnService,
)
from apps.purchases.models import PurchaseInvoice, PurchaseReturn, SupplierPayment
from apps.purchases.services import (
    PurchaseInvoiceService,
    PurchaseReturnService,
    SupplierPaymentService,
)
from apps.contacts.models import Contact
from apps.contacts.services import ContactService
from apps.treasury.models import CashBankAccount, ExpenseCategory, TreasuryVoucher
from apps.treasury.services import CashBankService, TreasurySetupService, TreasuryVoucherService
from apps.audit.services import AuditService
from apps.tenants.models import Branch, Company, CompanyMembership, Currency, ExchangeRate


class Command(BaseCommand):
    help = (
        "Seed idempotent TEST company, branches (Baghdad, Basra), exchange rate, "
        "and one user per role. Password must be provided via LEDAR_TEST_SEED_PASSWORD."
    )

    @transaction.atomic
    def handle(self, *args, **options):
        seed_password = os.getenv("LEDAR_TEST_SEED_PASSWORD", "").strip()
        if len(seed_password) < 12:
            raise CommandError(
                "LEDAR_TEST_SEED_PASSWORD environment variable is required and must be at least 12 characters."
            )

        company, company_created = Company.objects.get_or_create(
            code="TEST-LEDAR",
            defaults={
                "name": "TEST - شركة ليدار التجريبية",
                "base_currency": Currency.IQD,
                "secondary_currency": Currency.USD,
                "is_active": True,
            },
        )
        if company_created:
            AuditService.log(
                action=AuditLog.Action.COMPANY_CREATED,
                company=company,
                target_type="Company",
                target_id=company.id,
                metadata={"seed": "TEST", "name": company.name, "code": company.code},
            )

        baghdad, bgw_created = Branch.objects.get_or_create(
            company=company,
            code="TEST-BGW",
            defaults={"name": "TEST - فرع بغداد", "is_active": True},
        )
        if bgw_created:
            AuditService.log(
                action=AuditLog.Action.BRANCH_CREATED,
                company=company,
                branch=baghdad,
                target_type="Branch",
                target_id=baghdad.id,
                metadata={"seed": "TEST", "name": baghdad.name, "code": baghdad.code},
            )

        basra, bsr_created = Branch.objects.get_or_create(
            company=company,
            code="TEST-BSR",
            defaults={"name": "TEST - فرع البصرة", "is_active": True},
        )
        if bsr_created:
            AuditService.log(
                action=AuditLog.Action.BRANCH_CREATED,
                company=company,
                branch=basra,
                target_type="Branch",
                target_id=basra.id,
                metadata={"seed": "TEST", "name": basra.name, "code": basra.code},
            )

        users_spec = [
            {
                "email": "owner.test@ledar.local",
                "full_name": "TEST - مالك الشركة",
                "role": CompanyMembership.Role.OWNER,
                "branch_scope": CompanyMembership.BranchScope.ALL_BRANCHES,
                "assigned_branch": None,
                "preferred_language": User.Language.AR,
            },
            {
                "email": "manager.test@ledar.local",
                "full_name": "TEST - مدير",
                "role": CompanyMembership.Role.MANAGER,
                "branch_scope": CompanyMembership.BranchScope.ALL_BRANCHES,
                "assigned_branch": None,
                "preferred_language": User.Language.AR,
            },
            {
                "email": "accountant.test@ledar.local",
                "full_name": "TEST - محاسب",
                "role": CompanyMembership.Role.ACCOUNTANT,
                "branch_scope": CompanyMembership.BranchScope.ALL_BRANCHES,
                "assigned_branch": None,
                "preferred_language": User.Language.EN,
            },
            {
                "email": "cashier.test@ledar.local",
                "full_name": "TEST - كاشير بغداد",
                "role": CompanyMembership.Role.CASHIER,
                "branch_scope": CompanyMembership.BranchScope.SINGLE_BRANCH,
                "assigned_branch": baghdad,
                "preferred_language": User.Language.AR,
            },
            {
                "email": "warehouse.test@ledar.local",
                "full_name": "TEST - أمين مخزن البصرة",
                "role": CompanyMembership.Role.WAREHOUSE_KEEPER,
                "branch_scope": CompanyMembership.BranchScope.SINGLE_BRANCH,
                "assigned_branch": basra,
                "preferred_language": User.Language.CKB,
            },
            {
                "email": "viewer.test@ledar.local",
                "full_name": "TEST - مشاهد فقط",
                "role": CompanyMembership.Role.VIEWER,
                "branch_scope": CompanyMembership.BranchScope.ALL_BRANCHES,
                "assigned_branch": None,
                "preferred_language": User.Language.AR,
            },
        ]

        owner_user = None
        for spec in users_spec:
            user, _ = User.objects.get_or_create(
                email=spec["email"],
                defaults={
                    "full_name": spec["full_name"],
                    "preferred_language": spec["preferred_language"],
                    "is_active": True,
                },
            )
            # Always sync password from LEDAR_TEST_SEED_PASSWORD and clear any lockout state
            user.set_password(seed_password)
            user.failed_login_attempts = 0
            user.locked_until = None
            user.save(update_fields=["password", "failed_login_attempts", "locked_until", "updated_at"])

            if spec["role"] == CompanyMembership.Role.OWNER:
                owner_user = user

            membership, m_created = CompanyMembership.objects.get_or_create(
                company=company,
                user=user,
                defaults={
                    "role": spec["role"],
                    "branch_scope": spec["branch_scope"],
                    "assigned_branch": spec["assigned_branch"],
                    "is_active": True,
                },
            )
            if m_created:
                AuditService.log(
                    action=AuditLog.Action.MEMBERSHIP_CREATED,
                    actor=owner_user,
                    company=company,
                    branch=spec["assigned_branch"] or baghdad,
                    target_type="CompanyMembership",
                    target_id=membership.id,
                    metadata={
                        "seed": "TEST",
                        "user_email": user.email,
                        "role": membership.role,
                        "branch_scope": membership.branch_scope,
                    },
                )

        if not ExchangeRate.objects.for_company(company).exists():
            rate = ExchangeRate.objects.create(
                company=company,
                from_currency=Currency.USD,
                to_currency=Currency.IQD,
                rate=Decimal("1310.000000"),
                effective_date=date.today(),
                created_by=owner_user,
            )
            AuditService.log(
                action=AuditLog.Action.EXCHANGE_RATE_UPDATED,
                actor=owner_user,
                company=company,
                branch=baghdad,
                target_type="ExchangeRate",
                target_id=rate.id,
                metadata={
                    "seed": "TEST",
                    "rate": str(rate.rate),
                    "effective_date": rate.effective_date.isoformat(),
                },
            )

        # Phase 02: Default Chart of Accounts + 3 balanced posted TEST entries
        ChartOfAccountsService.ensure_default_chart(company=company, actor=owner_user)
        owner_membership = CompanyMembership.objects.get(company=company, user=owner_user)
        acc_by_sys = {
            a.system_code: a
            for a in Account.objects.for_company(company).filter(system_code__isnull=False)
        }
        today = date.today()

        seed_entries = [
            {
                "source_reference": "TEST-SEED-JE-1",
                "entry_type": JournalEntry.EntryType.MANUAL,
                "currency": Currency.IQD,
                "exchange_rate": "1",
                "description": "TEST - قيد بيع نقدي وآجل لأسواق الرافدين",
                "lines": [
                    {
                        "account_id": str(acc_by_sys["CASH"].id),
                        "party_type": JournalLine.PartyType.NONE,
                        "party_name": "",
                        "movement_type": JournalLine.MovementType.RECEIPT,
                        "debit": "1500000.00",
                        "credit": "0.00",
                        "description": "TEST - دفعة نقدية",
                    },
                    {
                        "account_id": str(acc_by_sys["AR"].id),
                        "party_type": JournalLine.PartyType.CUSTOMER,
                        "party_name": "TEST - أسواق الرافدين",
                        "movement_type": JournalLine.MovementType.SALE,
                        "debit": "700000.00",
                        "credit": "0.00",
                        "description": "TEST - المتبقي على العميل",
                    },
                    {
                        "account_id": str(acc_by_sys["SALES"].id),
                        "party_type": JournalLine.PartyType.NONE,
                        "party_name": "",
                        "movement_type": JournalLine.MovementType.SALE,
                        "debit": "0.00",
                        "credit": "2200000.00",
                        "description": "TEST - قيمة المبيعات",
                    },
                ],
            },
            {
                "source_reference": "TEST-SEED-JE-2",
                "entry_type": JournalEntry.EntryType.MANUAL,
                "currency": Currency.USD,
                "exchange_rate": "1310.000000",
                "description": "TEST - مبيعات نقدية بالدولار بسعر صرف 1310",
                "lines": [
                    {
                        "account_id": str(acc_by_sys["CASH"].id),
                        "party_type": JournalLine.PartyType.NONE,
                        "party_name": "",
                        "movement_type": JournalLine.MovementType.RECEIPT,
                        "debit": "100.00",
                        "credit": "0.00",
                        "description": "TEST - قبض بالدولار",
                    },
                    {
                        "account_id": str(acc_by_sys["SALES"].id),
                        "party_type": JournalLine.PartyType.NONE,
                        "party_name": "",
                        "movement_type": JournalLine.MovementType.SALE,
                        "debit": "0.00",
                        "credit": "100.00",
                        "description": "TEST - مبيعات بالدولار",
                    },
                ],
            },
            {
                "source_reference": "TEST-SEED-JE-3",
                "entry_type": JournalEntry.EntryType.OPENING,
                "currency": Currency.IQD,
                "exchange_rate": "1",
                "description": "TEST - قيد افتتاحي لرأس المال",
                "lines": [
                    {
                        "account_id": str(acc_by_sys["CASH"].id),
                        "party_type": JournalLine.PartyType.NONE,
                        "party_name": "",
                        "movement_type": JournalLine.MovementType.OPENING,
                        "debit": "10000000.00",
                        "credit": "0.00",
                        "description": "TEST - رصيد الصندوق الافتتاحي",
                    },
                    {
                        "account_id": str(acc_by_sys["CAPITAL"].id),
                        "party_type": JournalLine.PartyType.NONE,
                        "party_name": "",
                        "movement_type": JournalLine.MovementType.OPENING,
                        "debit": "0.00",
                        "credit": "10000000.00",
                        "description": "TEST - رأس المال الافتتاحي",
                    },
                ],
            },
        ]

        for spec in seed_entries:
            if JournalEntry.objects.for_company(company).filter(source_reference=spec["source_reference"]).exists():
                continue
            JournalEntryService.create_entry(
                company=company,
                membership=owner_membership,
                entry_date=today,
                branch_id=baghdad.id,
                currency=spec["currency"],
                exchange_rate=spec["exchange_rate"],
                entry_type=spec["entry_type"],
                description=spec["description"],
                source_module="TEST_SEED",
                source_reference=spec["source_reference"],
                auto_post=True,
                lines=spec["lines"],
                actor=owner_user,
                active_branch=baghdad,
            )

        # Phase 03: Inventory TEST seed data (2 categories, 2 products, opening, transfer, stocktake)
        InventorySetupService.ensure_defaults(company=company)
        pcs_unit = UnitOfMeasure.objects.for_company(company).get(code="PCS")
        wh_bgw = WarehouseService.ensure_default_warehouse_for_branch(company=company, branch=baghdad)
        wh_bsr = WarehouseService.ensure_default_warehouse_for_branch(company=company, branch=basra)

        cat_appl, _ = Category.objects.get_or_create(
            company=company,
            code="TEST-APPL",
            defaults={"name": "TEST - أجهزة كهربائية", "is_active": True},
        )
        cat_elec, _ = Category.objects.get_or_create(
            company=company,
            code="TEST-ELEC",
            defaults={"name": "TEST - شاشات وإلكترونيات", "is_active": True},
        )

        fridge, _ = Product.objects.get_or_create(
            company=company,
            code="TEST-FR-SAM14",
            defaults={
                "name": "TEST - ثلاجة سامسونج 14 قدم",
                "name_en": "TEST - Samsung 14ft Fridge",
                "name_ckb": "TEST - ساردکەرەوەی سامسونگ 14 پێ",
                "category": cat_appl,
                "barcode": "TEST-88010014",
                "base_unit": pcs_unit,
                "retail_price_iqd": Decimal("850000.00"),
                "wholesale_price_iqd": Decimal("800000.00"),
                "reorder_level": Decimal("5.000"),
                "is_active": True,
            },
        )
        tv, _ = Product.objects.get_or_create(
            company=company,
            code="TEST-TV-TCL43",
            defaults={
                "name": "TEST - تلفزيون TCL 43 بوصة",
                "name_en": "TEST - TCL 43-inch TV",
                "name_ckb": "TEST - تەلەفزیۆنی TCL 43 ئینج",
                "category": cat_elec,
                "barcode": "TEST-69010043",
                "base_unit": pcs_unit,
                "retail_price_iqd": Decimal("180000.00"),
                "wholesale_price_iqd": Decimal("165000.00"),
                "reorder_level": Decimal("10.000"),
                "is_active": True,
            },
        )

        # Phase 05.1: Seed product images for TEST Fridge & TV (without altering quantities/prices)
        assets_dir = Path(__file__).resolve().parents[2] / "assets"
        for prod, fname in [(fridge, "test_fridge.jpg"), (tv, "test_tv.jpg")]:
            img_path = assets_dir / fname
            if not prod.image_data and img_path.exists():
                ProductService.set_product_image(
                    company=company,
                    membership=owner_membership,
                    product_id=prod.id,
                    raw_bytes=img_path.read_bytes(),
                    actor=owner_user,
                    active_branch=baghdad,
                )

        if not InventoryDocument.objects.for_company(company).filter(reference_key="TEST-INV-OPN-BGW").exists():
            InventoryMovementService.post_opening_stock(
                company=company,
                membership=owner_membership,
                warehouse_id=wh_bgw.id,
                doc_date=today,
                notes="TEST - إدخال افتتاحي لمخزن بغداد",
                reference_key="TEST-INV-OPN-BGW",
                lines=[
                    {"product_id": str(fridge.id), "quantity": "20", "unit_cost_iqd": "700000.00"},
                    {"product_id": str(tv.id), "quantity": "30", "unit_cost_iqd": "140000.00"},
                ],
                actor=owner_user,
            )

        if not InventoryDocument.objects.for_company(company).filter(reference_key="TEST-INV-OPN-BSR").exists():
            InventoryMovementService.post_opening_stock(
                company=company,
                membership=owner_membership,
                warehouse_id=wh_bsr.id,
                doc_date=today,
                notes="TEST - إدخال افتتاحي لمخزن البصرة",
                reference_key="TEST-INV-OPN-BSR",
                lines=[
                    {"product_id": str(fridge.id), "quantity": "7", "unit_cost_iqd": "700000.00"},
                ],
                actor=owner_user,
            )

        if not InventoryDocument.objects.for_company(company).filter(reference_key="TEST-INV-TRF-1").exists():
            InventoryMovementService.post_transfer(
                company=company,
                membership=owner_membership,
                source_warehouse_id=wh_bgw.id,
                destination_warehouse_id=wh_bsr.id,
                doc_date=today,
                notes="TEST - تحويل 3 ثلاجات من بغداد إلى البصرة",
                reference_key="TEST-INV-TRF-1",
                lines=[{"product_id": str(fridge.id), "quantity": "3"}],
                actor=owner_user,
            )

        if not InventoryDocument.objects.for_company(company).filter(reference_key="TEST-INV-ADJ-1").exists():
            InventoryMovementService.post_stocktake_adjustment(
                company=company,
                membership=owner_membership,
                warehouse_id=wh_bgw.id,
                doc_date=today,
                notes="TEST - تسوية جرد بغداد (تلفزيون فعلي 28)",
                reference_key="TEST-INV-ADJ-1",
                lines=[{"product_id": str(tv.id), "actual_quantity": "28"}],
                actor=owner_user,
            )

        # Phase 04: Sales TEST seed data (Invoice, POS, Return, Customer Receipt)
        inv1 = SalesInvoice.objects.for_company(company).filter(reference_key="TEST-SALE-INV-1").first()
        if inv1 is None:
            inv1 = SalesInvoiceService.create_invoice(
                company=company,
                membership=owner_membership,
                invoice_date=today,
                branch_id=baghdad.id,
                warehouse_id=wh_bgw.id,
                customer_name="TEST - أسواق الرافدين",
                currency=Currency.IQD,
                price_tier=PriceTier.RETAIL,
                discount_amount="10000.00",
                paid_amount="800000.00",
                is_pos=False,
                auto_post=True,
                notes="TEST - فاتورة بيع بغداد لأسواق الرافدين",
                reference_key="TEST-SALE-INV-1",
                lines=[
                    {"product_id": str(fridge.id), "quantity": "1", "unit_price": "850000.00", "line_discount": "0"},
                    {"product_id": str(tv.id), "quantity": "2", "unit_price": "180000.00", "line_discount": "0"},
                ],
                actor=owner_user,
                active_branch=baghdad,
            )

        if not SalesInvoice.objects.for_company(company).filter(reference_key="TEST-SALE-POS-1").exists():
            SalesInvoiceService.create_invoice(
                company=company,
                membership=owner_membership,
                invoice_date=today,
                branch_id=baghdad.id,
                warehouse_id=wh_bgw.id,
                customer_name="TEST - زبون كاشير",
                currency=Currency.IQD,
                price_tier=PriceTier.RETAIL,
                discount_amount="0.00",
                paid_amount="180000.00",
                is_pos=True,
                auto_post=True,
                notes="TEST - بيع كاشير نقدي بغداد",
                reference_key="TEST-SALE-POS-1",
                lines=[
                    {"product_id": str(tv.id), "quantity": "1", "unit_price": "180000.00", "line_discount": "0"},
                ],
                actor=owner_user,
                active_branch=baghdad,
            )

        if not SalesReturn.objects.for_company(company).filter(reference_key="TEST-SALE-RET-1").exists():
            tv_line = inv1.lines.filter(product=tv).first()
            if tv_line:
                SalesReturnService.create_return(
                    company=company,
                    membership=owner_membership,
                    invoice_id=inv1.id,
                    return_date=today,
                    settlement_type=SalesReturn.SettlementType.CASH,
                    notes="TEST - مرتجع تلفزيون واحد من الفاتورة الأولى",
                    reference_key="TEST-SALE-RET-1",
                    lines=[{"invoice_line_id": str(tv_line.id), "quantity": "1"}],
                    actor=owner_user,
                )

        if not CustomerReceipt.objects.for_company(company).filter(reference_key="TEST-SALE-RCV-1").exists():
            CustomerReceiptService.create_receipt(
                company=company,
                membership=owner_membership,
                receipt_date=today,
                invoice_id=inv1.id,
                amount="150000.00",
                notes="TEST - سند قبض دفعة من أسواق الرافدين",
                reference_key="TEST-SALE-RCV-1",
                actor=owner_user,
                active_branch=baghdad,
            )

        # Phase 05: Purchases TEST seed data (Purchase Invoice, Purchase Return, Supplier Payment)
        pinv1 = PurchaseInvoice.objects.for_company(company).filter(reference_key="TEST-PUR-INV-1").first()
        if pinv1 is None:
            pinv1 = PurchaseInvoiceService.create_invoice(
                company=company,
                membership=owner_membership,
                invoice_date=today,
                branch_id=baghdad.id,
                warehouse_id=wh_bgw.id,
                supplier_name="TEST - شركة الرافدين للتجارة",
                supplier_invoice_number="SUP-2026-101",
                currency=Currency.IQD,
                discount_amount="0.00",
                paid_amount="2050000.00",
                auto_post=True,
                notes="TEST - فاتورة شراء بغداد من شركة الرافدين للتجارة",
                reference_key="TEST-PUR-INV-1",
                lines=[
                    {"product_id": str(fridge.id), "quantity": "5", "unit_cost": "720000.00", "line_discount": "0"},
                    {"product_id": str(tv.id), "quantity": "10", "unit_cost": "145000.00", "line_discount": "0"},
                ],
                actor=owner_user,
                active_branch=baghdad,
            )

        if not PurchaseReturn.objects.for_company(company).filter(reference_key="TEST-PUR-RET-1").exists():
            tv_pline = pinv1.lines.filter(product=tv).first()
            if tv_pline:
                PurchaseReturnService.create_return(
                    company=company,
                    membership=owner_membership,
                    invoice_id=pinv1.id,
                    return_date=today,
                    settlement_type=PurchaseReturn.SettlementType.CASH,
                    notes="TEST - مرتجع تلفزيونين نقداً من فاتورة الشراء الأولى",
                    reference_key="TEST-PUR-RET-1",
                    lines=[{"invoice_line_id": str(tv_pline.id), "quantity": "2"}],
                    actor=owner_user,
                )

        if not SupplierPayment.objects.for_company(company).filter(reference_key="TEST-PUR-PAY-1").exists():
            SupplierPaymentService.create_payment(
                company=company,
                membership=owner_membership,
                payment_date=today,
                invoice_id=pinv1.id,
                amount="1000000.00",
                notes="TEST - سند دفع نقدي لشركة الرافدين للتجارة",
                reference_key="TEST-PUR-PAY-1",
                actor=owner_user,
                active_branch=baghdad,
            )

        # Phase 06: Contacts TEST seed data (existing customer 250k, existing supplier 2M, new opening customer 100k)
        Contact.objects.get_or_create(
            company=company,
            contact_type=Contact.ContactType.CUSTOMER,
            name="TEST - أسواق الرافدين",
            defaults={
                "code": "CUS-0001",
                "phone": "07701234567",
                "address": "بغداد — الكرادة",
                "credit_limit_iqd": Decimal("500000.00"),
                "notes": "TEST - عميل الجملة والمفرد",
                "is_active": True,
                "created_by": owner_user,
            },
        )
        supp_contact, _ = Contact.objects.get_or_create(
            company=company,
            contact_type=Contact.ContactType.SUPPLIER,
            name="TEST - شركة الرافدين للتجارة",
            defaults={
                "code": "SUP-0001",
                "phone": "07809876543",
                "address": "بغداد — جميلة",
                "credit_limit_iqd": Decimal("5000000.00"),
                "notes": "TEST - المورد الرئيسي للأجهزة",
                "is_active": True,
                "created_by": owner_user,
            },
        )
        if supp_contact.credit_limit_iqd is None:
            supp_contact.credit_limit_iqd = Decimal("5000000.00")
            supp_contact.save(update_fields=["credit_limit_iqd", "updated_at"])
        opening_cust, _ = Contact.objects.get_or_create(
            company=company,
            contact_type=Contact.ContactType.CUSTOMER,
            name="TEST - محلات دجلة",
            defaults={
                "code": "CUS-0002",
                "phone": "07712223344",
                "address": "بغداد — المنصور",
                "credit_limit_iqd": Decimal("300000.00"),
                "notes": "TEST - عميل برصيد افتتاحي 100,000",
                "is_active": True,
                "created_by": owner_user,
            },
        )
        if opening_cust.opening_journal_entry_id is None:
            ContactService.post_opening_balance(
                company=company,
                membership=owner_membership,
                contact_id=opening_cust.id,
                amount="100000.00",
                entry_date=today,
                currency=Currency.IQD,
                notes="TEST - رصيد افتتاحي لمحلات دجلة",
                actor=owner_user,
                active_branch=baghdad,
            )

        # Phase 07: Treasury TEST seed data (Cashboxes, Bank, 50k Receipt, 100k Rent Expense, 200k Transfer)
        TreasurySetupService.ensure_defaults(company=company, actor=owner_user)
        bgw_cash_iqd = CashBankAccount.objects.for_company(company).get(
            branch=baghdad, kind=CashBankAccount.AccountKind.CASHBOX, currency=Currency.IQD, is_default=True
        )
        bank_acc = CashBankAccount.objects.for_company(company).filter(code="BNK-0001").first()
        if bank_acc is None:
            CashBankService.create_bank_or_cash_account(
                company=company,
                membership=owner_membership,
                kind=CashBankAccount.AccountKind.BANK,
                code="BNK-0001",
                name="TEST - مصرف الرشيد التجاري",
                bank_name="TEST - مصرف الرشيد",
                account_number="IQ00-TEST-0001-8899",
                currency=Currency.IQD,
                branch_id=baghdad.id,
                actor=owner_user,
                active_branch=baghdad,
            )
            bank_acc = CashBankAccount.objects.for_company(company).get(code="BNK-0001")

        cust_rafidain = Contact.objects.for_company(company).filter(
            contact_type=Contact.ContactType.CUSTOMER, name="TEST - أسواق الرافدين"
        ).first()
        if not TreasuryVoucher.objects.for_company(company).filter(reference_key="TEST-TR-RV-1").exists():
            TreasuryVoucherService.create_voucher(
                company=company,
                membership=owner_membership,
                voucher_type=TreasuryVoucher.VoucherType.RECEIPT,
                voucher_date=today,
                cash_account_id=bgw_cash_iqd.id,
                amount="50000.00",
                contact_id=cust_rafidain.id if cust_rafidain else None,
                sales_invoice_id=inv1.id,
                description="TEST - سند قبض 50,000 من أسواق الرافدين على فاتورة المبيعات",
                reference_key="TEST-TR-RV-1",
                actor=owner_user,
            )

        rent_cat = ExpenseCategory.objects.for_company(company).get(code="RENT")
        if not TreasuryVoucher.objects.for_company(company).filter(reference_key="TEST-TR-EXP-1").exists():
            TreasuryVoucherService.create_voucher(
                company=company,
                membership=owner_membership,
                voucher_type=TreasuryVoucher.VoucherType.EXPENSE,
                voucher_date=today,
                cash_account_id=bgw_cash_iqd.id,
                amount="100000.00",
                expense_category_id=rent_cat.id,
                description="TEST - مصروف إيجار شهري فرع بغداد",
                reference_key="TEST-TR-EXP-1",
                actor=owner_user,
            )

        if not TreasuryVoucher.objects.for_company(company).filter(reference_key="TEST-TR-TRF-1").exists():
            TreasuryVoucherService.create_voucher(
                company=company,
                membership=owner_membership,
                voucher_type=TreasuryVoucher.VoucherType.TRANSFER,
                voucher_date=today,
                cash_account_id=bgw_cash_iqd.id,
                destination_cash_account_id=bank_acc.id,
                amount="200000.00",
                description="TEST - تحويل من صندوق بغداد دينار إلى مصرف الرشيد التجاري",
                reference_key="TEST-TR-TRF-1",
                actor=owner_user,
            )

        # Phase 07 fix (in Phase 08): 50,000 IQD TEST payment voucher to supplier linked to PINV-1
        if not TreasuryVoucher.objects.for_company(company).filter(reference_key="TEST-TR-PV-1").exists():
            TreasuryVoucherService.create_voucher(
                company=company,
                membership=owner_membership,
                voucher_type=TreasuryVoucher.VoucherType.PAYMENT,
                voucher_date=today,
                cash_account_id=bgw_cash_iqd.id,
                amount="50000.00",
                contact_id=supp_contact.id,
                purchase_invoice_id=pinv1.id,
                description="TEST - سند صرف 50,000 لشركة الرافدين للتجارة على فاتورة المشتريات",
                reference_key="TEST-TR-PV-1",
                actor=owner_user,
            )

        # Phase 09: Company Profile, PRO Subscription, Viewer2 TEST user, and TEST Backup
        from apps.tenants.models import CompanyBackup, CompanySubscription
        from apps.tenants.subscription_backup import BackupService, SubscriptionService

        if not company.phone:
            company.phone = "0770 123 4567"
            company.address = "بغداد — المنصور — شارع الأميرات"
            company.tax_number = "IQ-TAX-2026-0099"
            company.invoice_footer_note = "شكراً لتعاملكم معنا — البضاعة المباعة لا ترد إلا خلال 7 أيام وفق الفاتورة الأصلية."
            company.save(update_fields=["phone", "address", "tax_number", "invoice_footer_note", "updated_at"])

        SubscriptionService.ensure_subscription(company=company, default_plan=CompanySubscription.PlanCode.PRO)

        viewer2, v2_created = User.objects.get_or_create(
            email="viewer2.test@ledar.local",
            defaults={"full_name": "TEST - مشاهد تقارير إضافي", "preferred_language": User.Language.AR},
        )
        viewer2.set_password(test_password)
        viewer2.save()
        CompanyMembership.objects.get_or_create(
            company=company,
            user=viewer2,
            defaults={
                "role": CompanyMembership.Role.VIEWER,
                "branch_scope": CompanyMembership.BranchScope.ALL_BRANCHES,
                "is_active": True,
            },
        )

        if not CompanyBackup.objects.for_company(company).exists():
            BackupService.create_backup(
                company=company,
                membership=owner_membership,
                backup_type=CompanyBackup.BackupType.MANUAL,
                notes="TEST - نسخة احتياطية تجريبية للفحص",
                actor=owner_user,
                active_branch=baghdad,
            )

        self.stdout.write(self.style.SUCCESS("LEDAR TEST seed data is ready."))
