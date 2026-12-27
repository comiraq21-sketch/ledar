import { emitToast } from '../context/ToastContext';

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

function inferSuccessToastMessage(
  path: string,
  method: string,
  data: Record<string, unknown> | null
): { kind: 'success' | 'warning' | 'info'; message: string } | null {
  // Skip noisy auth/session/notification background posts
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

  const docNum =
    (typeof data?.invoice_number === 'string' && data.invoice_number) ||
    (typeof data?.voucher_number === 'string' && data.voucher_number) ||
    (typeof data?.entry_number === 'string' && data.entry_number) ||
    (typeof data?.receipt_number === 'string' && data.receipt_number) ||
    (typeof data?.payment_number === 'string' && data.payment_number) ||
    (typeof data?.return_number === 'string' && data.return_number) ||
    (typeof data?.quotation_number === 'string' && data.quotation_number) ||
    (typeof data?.document_number === 'string' && data.document_number) ||
    (typeof data?.batch_number === 'string' && data.batch_number) ||
    (typeof data?.name === 'string' && data.name) ||
    (typeof data?.code === 'string' && data.code) ||
    '';

  const suffix = docNum ? ` (${docNum})` : '';

  if (method === 'DELETE') {
    return { kind: 'warning', message: `تم الحذف بنجاح${suffix}` };
  }
  if (path.includes('/cancel')) {
    return { kind: 'warning', message: `تم إلغاء المستند وعكس قيده بنجاح${suffix}` };
  }
  if (path.includes('/reverse')) {
    return { kind: 'warning', message: `تم عكس القيد المحاسبي بنجاح${suffix}` };
  }
  if (path.includes('/rollback')) {
    return { kind: 'warning', message: `تم التراجع عن دفعة الاستيراد بنجاح${suffix}` };
  }
  if (path.includes('/post')) {
    return { kind: 'success', message: `تم الاعتماد والترحيل بنجاح${suffix}` };
  }
  if (path.includes('/convert')) {
    return { kind: 'success', message: `تم تحويل عرض السعر إلى فاتورة بنجاح${suffix}` };
  }
  if (path.includes('/import') && path.includes('/commit')) {
    return { kind: 'success', message: `تم اعتماد الاستيراد بنجاح${suffix}` };
  }
  if (path.includes('/backup')) {
    return { kind: 'success', message: path.includes('/restore') ? 'تمت استعادة النسخة الاحتياطية بنجاح' : 'تم إنشاء النسخة الاحتياطية بنجاح' };
  }
  if (path.includes('/permissions')) {
    return { kind: 'success', message: 'تم حفظ الصلاحيات وتفعيلها فوراً' };
  }
  if (path.includes('/sales/invoices')) {
    return {
      kind: 'success',
      message: data?.status === 'POSTED'
        ? `تم إنشاء الفاتورة ${docNum} وترحيلها بنجاح`
        : `تم حفظ الفاتورة${suffix} بنجاح`,
    };
  }
  if (path.includes('/purchases/invoices')) {
    return {
      kind: 'success',
      message: data?.status === 'POSTED'
        ? `تم إنشاء فاتورة الشراء ${docNum} وترحيلها بنجاح`
        : `تم حفظ فاتورة الشراء${suffix} بنجاح`,
    };
  }
  if (path.includes('/vouchers') || path.includes('/receipts') || path.includes('/payments')) {
    return { kind: 'success', message: `تم حفظ السند${suffix} بنجاح` };
  }
  if (method === 'PATCH' || method === 'PUT') {
    return { kind: 'success', message: `تم التعديل والحفظ بنجاح${suffix}` };
  }
  if (method === 'POST') {
    return { kind: 'success', message: `تم الحفظ بنجاح${suffix}` };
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
      emitToast({ kind: 'error', message });
    }
    throw new ApiError(response.status, code, message, details);
  }

  if (method !== 'GET' && !options.silentToast) {
    const toastInfo = inferSuccessToastMessage(path, method, data);
    if (toastInfo) {
      emitToast(toastInfo);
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
    const message = typeof data?.message === 'string' ? data.message : 'Upload failed';
    throw new ApiError(response.status, code, message);
  }

  return data as T;
}
