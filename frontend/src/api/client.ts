import { emitToast, type ToastKind } from '../context/ToastContext';
import { emitDataChanged } from '../utils/dataSync';

export class ApiError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function getCookie(name: string): string | null {
  const cookies = document.cookie ? document.cookie.split('; ') : [];
  for (const cookie of cookies) {
    const [k, ...rest] = cookie.split('=');
    if (k === name) {
      return decodeURIComponent(rest.join('='));
    }
  }
  return null;
}

async function ensureCsrfToken(): Promise<string> {
  let token = getCookie('csrftoken');
  if (!token) {
    const res = await fetch('/api/v1/auth/csrf/', {
      method: 'GET',
      credentials: 'include',
    });
    if (res.ok) {
      const data = (await res.json()) as { csrfToken?: string };
      token = data.csrfToken || getCookie('csrftoken');
    }
  }
  return token || '';
}

function formatShortMoney(raw: unknown, currency?: unknown): string {
  if (raw === null || raw === undefined || raw === '') return '';
  const n = Number(String(raw).replace(/,/g, ''));
  if (!Number.isFinite(n) || n === 0) return '';
  const hasDec = Math.abs(n - Math.trunc(n)) > 1e-6;
  const numStr = n.toLocaleString('en-US', {
    minimumFractionDigits: hasDec ? 2 : 0,
    maximumFractionDigits: 2,
  });
  const cur = String(currency || 'IQD').toUpperCase();
  const curLbl = cur === 'USD' ? '$' : cur === 'IQD' ? 'د.ع' : cur;
  return cur === 'USD' ? `$${numStr}` : `${numStr} ${curLbl}`;
}

function buildDetailLine(data: Record<string, unknown> | null): string {
  if (!data || typeof data !== 'object') return '';
  const docNum =
    (typeof data.invoice_number === 'string' && data.invoice_number) ||
    (typeof data.voucher_number === 'string' && data.voucher_number) ||
    (typeof data.entry_number === 'string' && data.entry_number) ||
    (typeof data.receipt_number === 'string' && data.receipt_number) ||
    (typeof data.payment_number === 'string' && data.payment_number) ||
    (typeof data.return_number === 'string' && data.return_number) ||
    (typeof data.quotation_number === 'string' && data.quotation_number) ||
    (typeof data.document_number === 'string' && data.document_number) ||
    (typeof data.batch_number === 'string' && data.batch_number) ||
    (typeof data.code === 'string' && !data.name ? data.code : '') ||
    '';

  const partyOrName =
    (typeof data.customer_name === 'string' && data.customer_name) ||
    (typeof data.supplier_name === 'string' && data.supplier_name) ||
    (typeof data.party_name === 'string' && data.party_name) ||
    (typeof data.contact_name === 'string' && data.contact_name) ||
    (typeof data.full_name === 'string' && data.full_name) ||
    (typeof data.name === 'string' && data.name) ||
    '';

  const amtStr = formatShortMoney(
    data.total_amount ?? data.amount ?? data.total_debit ?? data.rate,
    data.currency
  );

  const parts = [docNum, partyOrName, amtStr].filter((p) => Boolean(p && p.trim()));
  return parts.join(' — ');
}

function inferSuccessToastMessage(
  path: string,
  method: string,
  data: Record<string, unknown> | null
): { kind: ToastKind; title: string; message: string } | null {
  // Skip noisy auth/session/notification/preview background posts
  if (
    path.includes('/auth/login') ||
    path.includes('/auth/logout') ||
    path.includes('/auth/switch-branch') ||
    path.includes('/auth/select-company') ||
    path.includes('/notifications/') ||
    path.includes('/ai/ask') ||
    path.includes('/preview')
  ) {
    return null;
  }

  const detail = buildDetailLine(data);

  if (method === 'DELETE') {
    return { kind: 'delete', title: 'تم الحذف بنجاح', message: detail };
  }
  if (path.includes('/cancel')) {
    return { kind: 'delete', title: 'تم إلغاء المستند بنجاح', message: detail };
  }
  if (path.includes('/reverse')) {
    return { kind: 'warning', title: 'تم عكس القيد المحاسبي بنجاح', message: detail };
  }
  if (path.includes('/rollback')) {
    return { kind: 'delete', title: 'تم التراجع عن دفعة الاستيراد بنجاح', message: detail };
  }
  if (path.includes('/post')) {
    return { kind: 'success', title: 'تم الاعتماد والترحيل بنجاح', message: detail };
  }
  if (path.includes('/convert')) {
    return { kind: 'success', title: 'تم تحويل عرض السعر إلى فاتورة', message: detail };
  }
  if (path.includes('/import') && path.includes('/commit')) {
    return { kind: 'success', title: 'تم اعتماد الاستيراد بنجاح', message: detail };
  }
  if (path.includes('/backup')) {
    return {
      kind: 'success',
      title: path.includes('/restore') ? 'تمت استعادة النسخة الاحتياطية بنجاح' : 'تم إنشاء النسخة الاحتياطية بنجاح',
      message: detail,
    };
  }
  if (path.includes('/permissions')) {
    return { kind: 'success', title: 'تم حفظ الصلاحيات بنجاح', message: detail };
  }
  if (path.includes('/tenants/company')) {
    return { kind: 'success', title: 'تم حفظ الإعدادات بنجاح', message: detail };
  }
  if (path.includes('/tenants/exchange-rates')) {
    return { kind: 'success', title: 'تم حفظ سعر الصرف بنجاح', message: detail };
  }
  if (path.includes('/sales/invoices')) {
    return {
      kind: 'success',
      title: data?.status === 'POSTED' ? 'تم إنشاء الفاتورة وترحيلها' : 'تم حفظ مسودة الفاتورة',
      message: detail,
    };
  }
  if (path.includes('/sales/pos')) {
    return { kind: 'success', title: 'تم إنشاء الفاتورة وترحيلها', message: detail };
  }
  if (path.includes('/purchases/invoices')) {
    return {
      kind: 'success',
      title: data?.status === 'POSTED' ? 'تم إنشاء فاتورة الشراء وترحيلها' : 'تم حفظ مسودة فاتورة الشراء',
      message: detail,
    };
  }
  if (path.includes('/returns')) {
    return { kind: 'success', title: 'تم تسجيل المرتجع وترحيله', message: detail };
  }
  if (path.includes('/quotations')) {
    return { kind: 'success', title: 'تم حفظ عرض السعر بنجاح', message: detail };
  }
  if (path.includes('/discount-vouchers')) {
    return {
      kind: 'success',
      title: data?.status === 'POSTED' ? 'تم إنشاء السند وترحيله' : 'تم حفظ مسودة السند',
      message: detail,
    };
  }
  if (path.includes('/vouchers') || path.includes('/receipts') || path.includes('/payments')) {
    return { kind: 'success', title: 'تم حفظ السند وترحيله', message: detail };
  }
  if (path.includes('/accounting/entries')) {
    return {
      kind: 'success',
      title: data?.status === 'POSTED' ? 'تم إنشاء القيد وترحيله' : 'تم حفظ مسودة القيد',
      message: detail,
    };
  }
  if (path.includes('/inventory/transfers')) {
    return { kind: 'success', title: 'تم التحويل بين المخازن بنجاح', message: detail };
  }
  if (path.includes('/inventory/stocktake')) {
    return { kind: 'success', title: 'تم حفظ جرد المخزون بنجاح', message: detail };
  }
  if (method === 'PATCH' || method === 'PUT') {
    return { kind: 'success', title: 'تم التعديل بنجاح', message: detail };
  }
  if (method === 'POST') {
    return { kind: 'success', title: 'تم الحفظ بنجاح', message: detail };
  }
  return null;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    body?: unknown;
    silentToast?: boolean;
  } = {}
): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (method !== 'GET') {
    const csrf = await ensureCsrfToken();
    if (csrf) {
      headers['X-CSRFToken'] = csrf;
    }
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      credentials: 'include',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Network error');
  }

  let data: Record<string, unknown> | null = null;
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    data = null;
  }

  if (!response.ok) {
    const code = typeof data?.code === 'string' ? data.code : 'API_ERROR';
    const message = typeof data?.message === 'string' ? data.message : 'تعذّر تنفيذ العملية، يرجى التحقق من البيانات والمحاولة مجدداً.';
    const details =
      data?.details && typeof data.details === 'object'
        ? (data.details as Record<string, unknown>)
        : undefined;
    if (method !== 'GET' && !options.silentToast && !path.includes('/auth/login')) {
      emitToast({ kind: 'error', title: 'تعذّر إتمام العملية', message });
    }
    throw new ApiError(response.status, code, message, details);
  }

  if (method !== 'GET') {
    if (!path.includes('/auth/') && !path.includes('/ai/ask') && !path.includes('/preview')) {
      emitDataChanged(path);
    }
    if (!options.silentToast) {
      const toastInfo = inferSuccessToastMessage(path, method, data);
      if (toastInfo) {
        emitToast(toastInfo);
      }
    }
  }

  return data as T;
}

export async function apiUpload<T>(path: string, formData: FormData): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  const csrf = await ensureCsrfToken();
  if (csrf) {
    headers['X-CSRFToken'] = csrf;
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method: 'POST',
      credentials: 'include',
      headers,
      body: formData,
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Network error');
  }

  let data: Record<string, unknown> | null = null;
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    data = null;
  }

  if (!response.ok) {
    const code = typeof data?.code === 'string' ? data.code : 'API_ERROR';
    const message = typeof data?.message === 'string' ? data.message : 'تعذّر رفع الملف، يرجى التحقق والمحاولة مجدداً.';
    emitToast({ kind: 'error', title: 'تعذّر إتمام العملية', message });
    throw new ApiError(response.status, code, message);
  }

  if (!path.includes('/preview') && !path.includes('/ocr')) {
    if (path.includes('/logo')) {
      emitToast({ kind: 'success', title: 'تم حفظ الشعار بنجاح', message: '' });
    } else if (path.includes('/print-template/validate')) {
      const tplName = typeof data?.name === 'string' ? data.name : '';
      emitToast({ kind: 'success', title: 'تم استيراد القالب بنجاح', message: tplName });
    } else if (path.includes('/image')) {
      emitToast({ kind: 'success', title: 'تم حفظ الصورة بنجاح', message: '' });
    }
  }

  return data as T;
}
