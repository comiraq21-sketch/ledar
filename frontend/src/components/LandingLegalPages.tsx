import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Building2,
  CheckCircle2,
  FileText,
  Info,
  Mail,
  MessageCircle,
  Phone,
  RefreshCcw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { ApiError, apiRequest } from '../api/client';
import { useI18n } from '../i18n/I18nContext';
import { BrandLogo } from './BrandLogo';
import { LanguageSwitcher } from './LanguageSwitcher';

export type LegalPageSlug = 'about' | 'contact' | 'privacy' | 'terms' | 'refund';

export interface LegalPageCmsEntry {
  title: string;
  subtitle: string;
  body: string;
}

export interface PublicLandingConfig {
  platform_name?: string;
  contact_phone?: string;
  contact_email?: string;
  whatsapp_number?: string;
  trial_days?: number;
  grace_days?: number;
  social_links?: Record<string, string>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  landing_content?: Record<string, any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  plans?: any[];
}

interface LandingLegalPagesProps {
  page: LegalPageSlug;
  liveCfg: PublicLandingConfig | null;
  onNavigate: (page: LegalPageSlug | null) => void;
  onStartTrial: () => void;
}

export const DEFAULT_LEGAL_PAGES_CMS: Record<LegalPageSlug, Record<'ar' | 'en' | 'ckb', LegalPageCmsEntry>> = {
  about: {
    ar: {
      title: 'من نحن — LEDAR | ليدار',
      subtitle: 'نظام محاسبة وإدارة أعمال عراقي متكامل، صُمم ليكون دقيقاً وسريعاً وسهل الاستخدام لكل شركة ومتجر.',
      body: `## لماذا أنشأنا ليدار؟
جاءت فكرة LEDAR | ليدار لحل مشكلة حقيقية تواجه الشركات والمتاجر في العراق والمنطقة: التشتت بين برامج مبيعات منفصلة وملفات إكسل ودفاتر ورقية تسبب فروقاً في الذمم والمخزون.

## ما الذي يميزنا؟
نبني نظاماً يجمع بين الدقة المحاسبية المزدوجة (Double-Entry) والواجهة العربية البسيطة والسريعة التي تعمل على الحاسوب والهاتف بسلاسة.
- دعم كامل للدينار العراقي والدولار الأمريكي مع سعر صرف موثق لكل معاملة.
- دعم ثلاث لغات أصيلة: العربية، الإنجليزية، والكردية السورانية.
- فروع ومخازن متعددة، كاشير POS، وحدات بالكارتون والقطعة، رواتب وصلاحيات، ومساعد ذكي مدمج.
- إعداد وتدريب ودعم فني مباشر باللغة العربية.

## التزامنا تجاه عملائنا
نطور النظام باستمرار بناءً على احتياجات المحاسبين وأصحاب الشركات الفعليين، مع ضمان استقرار الخدمة، أمان البيانات، وشفافية الأسعار.`,
    },
    en: {
      title: 'About Us — LEDAR',
      subtitle: 'An integrated cloud accounting and business ERP built for precision, speed, and simplicity.',
      body: `## Why We Built LEDAR
LEDAR was created to solve a real everyday challenge for growing businesses: fragmented sales apps, error-prone spreadsheets, and mismatched balances across branches and warehouses.

## What Sets Us Apart
We combine strict double-entry accounting accuracy with an effortless modern interface that works seamlessly on desktop and mobile.
- Full multi-currency support (IQD & USD) with documented exchange rates.
- Native trilingual experience: Arabic, English, and Sorani Kurdish.
- Multi-branch inventory, fast POS, carton/piece units, HR & permissions, and built-in AI assistant.
- Dedicated onboarding, training, and responsive local support.

## Our Commitment
We continuously evolve LEDAR alongside real accountants and business owners—delivering reliability, security, and transparent pricing.`,
    },
    ckb: {
      title: 'دەربارەی ئێمە — LEDAR | لیدار',
      subtitle: 'سیستەمێکی تەواوی ژمێریاری و بەڕێوەبردنی کارەکان، دروستکراوە بۆ وردی، خێرایی و ئاسانی بەکارهێنان.',
      body: `## بۆچی لیدارمان دروست کرد؟
LEDAR | لیدار دروست کرا بۆ چارەسەرکردنی کێشەی پەرشوبڵاوی نێوان بەرنامەی جیاواز و فایلەکانی ئێکسل کە دەبێتە هۆی جیاوازی لە قەرز و کۆگادا.

## چی ئێمە جیا دەکاتەوە؟
وردی ژمێریاری دوولایەنەمان لەگەڵ ڕووکارێکی ئاسان و خێرا کۆکردووەتەوە کە لەسەر کۆمپیوتەر و مۆبایل بە تەواوی کار دەکات.
- پشتگیری تەواوی دیناری عێراقی و دۆلاری ئەمریکی بە نرخی گۆڕینەوەی تۆمارکراو.
- سێ زمانی تەواو: کوردی سۆرانی، عەرەبی و ئینگلیزی.
- لق و کۆگای فرە، کاشێری POS، یەکەی کارتۆن و دانە، مووچە و دەسەڵاتەکان، و یاریدەدەری زیرەک.
- ڕاهێنان و پشتیوانی تەکنیکی ڕاستەوخۆ.

## پابەندبوونمان
بە بەردەوامی سیستەمەکە پەرە پێدەدەین بەپێی پێداویستی ژمێریاران و خاوەن کۆمپانیاکان، لەگەڵ گەرەنتی سەقامگیری و ئاسایشی داتا.`,
    },
  },
  contact: {
    ar: {
      title: 'اتصل بنا',
      subtitle: 'فريق LEDAR جاهز للإجابة على استفساراتك ومساعدتك في اختيار الباقة المناسبة وتفعيل شركتك.',
      body: 'تصل رسالتك مباشرة إلى إدارة المنصة وسيتواصل معك فريقنا بأسرع وقت خلال ساعات العمل الرسمية.',
    },
    en: {
      title: 'Contact Us',
      subtitle: 'The LEDAR team is ready to answer your questions and help onboard your company.',
      body: 'Your inquiry goes directly to the LEDAR Platform Console and our team will respond promptly during business hours.',
    },
    ckb: {
      title: 'پەیوەندیمان پێوە بکە',
      subtitle: 'تیمی LEDAR ئامادەیە بۆ وەڵامدانەوەی پرسیارەکانت و یارمەتیدانت لە چالاککردنی کۆمپانیاکەت.',
      body: 'نامەکەت ڕاستەوخۆ دەگاتە بەڕێوەبەرایەتی پلاتفۆرم و تیمەکەمان بە زووترین کات وەڵامت دەداتەوە.',
    },
  },
  privacy: {
    ar: {
      title: 'سياسة الخصوصية',
      subtitle: 'نلتزم في LEDAR | ليدار بحماية بيانات شركتك ومعاملاتك المالية بأعلى معايير الأمان والعزل التام.',
      body: `## 1. البيانات التي نجمعها
عند إنشاء حساب تجريبي أو تفعيل اشتراك لشركتك في نظام LEDAR، نقوم بجمع بيانات التعريف الأساسية فقط: اسم الشركة، اسم المالك، البريد الإلكتروني، رقم الهاتف، وبيانات التشغيل المحاسبية التي تدخلها داخل حسابك.

## 2. عزل البيانات وحمايتها
بيانات كل شركة معزولة منطقياً بالكامل عن باقي الشركات المشتركة على المنصة (Multi-Tenant Isolation). لا يمكن لأي شركة أخرى الاطلاع على فواتيرك أو عملائك أو تقاريرك المالية.
- تشفير الاتصال بالكامل عبر بروتوكول HTTPS/TLS.
- نسخ احتياطي دوري تلقائي مع إمكانية تحميل نسختك الاحتياطية في أي وقت.
- سجل تدقيق شامل يسجل كل عملية مالية وإدارية مع المستخدم والوقت.

## 3. استخدام البيانات وعدم مشاركتها
نستخدم بياناتك فقط لتشغيل النظام وتقديم الدعم الفني وتنبيهات الاشتراك. لا نبيع أو نؤجّر أو نشارك بياناتك المحاسبية مع أي طرف ثالث لأغراض تسويقية أو تجارية إطلاقاً.

## 4. حقوقك في بياناتك
تبقى المالك الحصري لجميع بياناتك. يمكنك تصدير تقاريرك ونسخك الاحتياطية في أي وقت، كما يمكنك طلب حذف حساب شركتك بشكل كامل عند الرغبة.`,
    },
    en: {
      title: 'Privacy Policy',
      subtitle: 'At LEDAR, we protect your company data and financial records with strict multi-tenant isolation and security.',
      body: `## 1. Information We Collect
When you start a free trial or activate a subscription on LEDAR, we collect essential account details including company name, owner name, email address, phone number, and the business records you enter in your workspace.

## 2. Data Isolation & Security
Every company workspace is strictly isolated from all other tenants on the platform. No other customer can access your invoices, contacts, inventory, or financial reports.
- End-to-end encrypted HTTPS/TLS connections.
- Automated scheduled backups with on-demand export capability.
- Comprehensive audit logs tracking every financial and administrative action.

## 3. How We Use Your Data
Your data is used solely to operate the ERP service, provide technical support, and deliver subscription notices. We never sell, rent, or share your financial data with third parties.

## 4. Your Data Ownership
You retain 100% ownership of your business records. You may export reports and backups at any time or request full account deletion.`,
    },
    ckb: {
      title: 'سیاسەتی تایبەتمەندی',
      subtitle: 'لە LEDAR | لیدار پابەندین بە پاراستنی داتای کۆمپانیا و مامەڵە داراییەکانت بە بەرزترین ئاستی ئاسایش.',
      body: `## 1. ئەو زانیارییانەی کۆی دەکەینەوە
لە کاتی دروستکردنی هەژماری تاقیکردنەوە یان چالاککردنی بەشداری لە LEDAR، تەنها زانیاری سەرەکی کۆدەکەینەوە: ناوی کۆمپانیا، ناوی خاوەنکار، ئیمەیڵ، ژمارەی مۆبایل، و تۆمارە ژمێریارییەکانی ناو هەژمارەکەت.

## 2. جیاکردنەوە و پاراستنی داتا
داتای هەر کۆمپانیایەک بە تەواوی لە کۆمپانیاکانی تر جیاکراوەتەوە. هیچ کۆمپانیایەکی تر ناتوانێت پسوولە و کڕیار و ڕاپۆرتەکانت ببینێت.
- کۆدکردنی تەواوی پەیوەندی بە HTTPS/TLS.
- کۆپی یەدەگی خۆکارانە بە بەردەوامی لەگەڵ توانای داگرتن لە هەر کاتێکدا.
- تۆماری وردبینی تەواو بۆ هەموو کردارە دارایی و کارگێڕییەکان.

## 3. بەکارهێنانی زانیاری
داتاکانت تەنها بۆ کارپێکردنی سیستەم و پشتیوانی تەکنیکی بەکاردێن. هەرگیز داتای دارایی کۆمپانیاکەت نافرۆشین و لەگەڵ لایەنی سێیەم هاوبەشی ناکەین.

## 4. مافی خاوەندارێتی داتا
تۆ خاوەنی سەدا سەدی داتاکانتیت و دەتوانیت لە هەر کاتێکدا ڕاپۆرت و کۆپی یەدەگ دەربکەیت یان داوای سڕینەوەی هەژمارەکەت بکەیت.`,
    },
  },
  terms: {
    ar: {
      title: 'شروط الاستخدام',
      subtitle: 'القواعد المنظمة لاستخدام منصة LEDAR | ليدار المحاسبية السحابية واشتراكات الشركات.',
      body: `## 1. نطاق الخدمة والترخيص
تمنحك منصة LEDAR ترخيصاً غير حصري لاستخدام النظام السحابي لإدارة المبيعات والمشتريات والمخزون والمحاسبة وفق حدود الباقة المختارة (عدد الفروع والمستخدمين ومزايا الذكاء الاصطناعي).

## 2. التجربة المجانية والاشتراكات
يحصل كل عميل جديد على تجربة مجانية لمدة 14 يوماً على الباقة الاحترافية دون الحاجة لبطاقة دفع. بعد انتهاء التجربة أو الاشتراك، تتوفر فترة سماح لمدة 7 أيام ثم ينتقل الحساب إلى وضع «القراءة فقط» حتى التجديد.

## 3. مسؤولية الحساب والصلاحيات
يتحمل مالك الشركة مسؤولية حفظ سرية كلمات المرور وتحديد صلاحيات المستخدمين داخل شركته، والتأكد من دقة القيود والمستندات المرحلة وفق القوانين المحلية المعمول بها.

## 4. الاستخدام المشروع والتوقف المؤقت
يُحظر إساءة استخدام المنصة أو محاولة الوصول غير المصرح به إلى بيانات شركات أخرى. تحتفظ إدارة المنصة بحق إيقاف أي حساب يخالف شروط الاستخدام مع إشعار مالك الشركة.`,
    },
    en: {
      title: 'Terms of Service',
      subtitle: 'Terms governing your use of the LEDAR cloud accounting ERP platform and company subscriptions.',
      body: `## 1. Service Scope & License
LEDAR grants your organization a non-exclusive license to use our cloud ERP for sales, purchasing, inventory, and double-entry accounting within your selected plan limits (branches, users, and AI features).

## 2. Free Trial & Subscriptions
New companies receive a 14-day free trial on the Pro plan with no credit card required. Upon expiration, a 7-day grace period applies, after which the account enters Read-Only mode until renewed—your data remains intact and exportable.

## 3. Account & Permissions Responsibility
The company owner is responsible for safeguarding credentials, assigning staff roles/permissions, and ensuring compliance of posted financial documents with local accounting regulations.

## 4. Acceptable Use
Any attempt to abuse the service or gain unauthorized access to other tenants is strictly prohibited and may result in account suspension.`,
    },
    ckb: {
      title: 'مەرجەکانی بەکارهێنان',
      subtitle: 'یاسا و مەرجەکانی بەکارهێنانی پلاتفۆرمی ژمێریاری LEDAR | لیدار و بەشداریکردنی کۆمپانیاکان.',
      body: `## 1. مەودای خزمەتگوزاری
پلاتفۆرمی LEDAR مۆڵەتی بەکارهێنانی سیستەمەکەت پێ دەدات بۆ بەڕێوەبردنی فرۆشتن، کڕین، کۆگا و ژمێریاری بەپێی سنووری پاکێجە هەڵبژێردراوەکەت.

## 2. تاقیکردنەوەی بێبەرامبەر و بەشداریکردن
هەر کۆمپانیایەکی نوێ 14 ڕۆژ تاقیکردنەوەی بێبەرامبەری هەیە بەبێ کارتی پارەدان. دوای تەواوبوونی ماوەکە، 7 ڕۆژ ماوەی لێخۆشبوون هەیە و پاشان هەژمار دەچێتە دۆخی تەنها خوێندنەوە تا نوێ دەکرێتەوە.

## 3. بەرپرسیارێتی هەژمار و دەسەڵاتەکان
خاوەنی کۆمپانیا بەرپرسیارە لە پاراستنی وشەی نهێنی و دیاریکردنی دەسەڵاتی بەکارهێنەرانی ناو کۆمپانیاکەی و دروستی بەڵگەنامە تۆمارکراوەکان.

## 4. بەکارهێنانی یاسایی
هەر هەوڵێک بۆ خراپ بەکارهێنانی سیستەم یان دەستگەیشتنی نایاسایی بە داتای کۆمپانیاکانی تر قەدەغەیە و دەبێتە هۆی ڕاگرتنی هەژمار.`,
    },
  },
  refund: {
    ar: {
      title: 'سياسة الاسترجاع وإلغاء الاشتراك',
      subtitle: 'شفافية كاملة في التفعيل والتجديد والاسترجاع وحماية بياناتك بعد الإلغاء.',
      body: `## 1. التجربة المجانية قبل الدفع
نمنحك 14 يوماً مجانياً كاملاً لتجربة جميع مزايا الباقة الاحترافية والتأكد من ملاءمة النظام لعملك قبل سداد أي مبلغ.

## 2. شروط الاسترجاع
يمكن طلب استرجاع كامل قيمة الاشتراك خلال 7 أيام من تاريخ أول تفعيل مدفوع في حال وجود عيب تقني جوهري يمنع استخدام النظام ولم يتم حله من فريق الدعم خلال 72 ساعة.
- يتم فحص طلب الاسترجاع وإتمامه عبر نفس وسيلة الدفع المتفق عليها خلال 5 إلى 7 أيام عمل.
- عمليات الترقية والتجديد اليدوية لا تُخصم تلقائياً ولا توجد أي رسوم مخفية.

## 3. إلغاء الاشتراك ومصير بياناتك
يمكنك عدم تجديد اشتراكك في أي وقت دون أي غرامات. عند انتهاء المدة لا تُحذف بياناتك؛ يبقى حسابك متاحاً للقراءة والطباعة وتصدير التقارير والنسخ الاحتياطية.`,
    },
    en: {
      title: 'Refund & Cancellation Policy',
      subtitle: 'Full transparency for activation, renewals, refunds, and keeping your data safe after cancellation.',
      body: `## 1. Try Free Before You Pay
Every new company gets a full 14-day free trial on the Pro plan so you can verify LEDAR fits your workflow before making any payment.

## 2. Refund Eligibility
A full refund may be requested within 7 days of your first paid activation if a critical technical issue prevents normal use and remains unresolved by our support team within 72 hours.
- Approved refunds are processed via your original payment method within 5–7 business days.
- Manual renewals never auto-charge your card and carry zero hidden fees.

## 3. Cancellation & Your Data
You may choose not to renew at any time with zero penalties. Your accounting data is never locked away—your account stays accessible in Read-Only mode for viewing, printing, and downloading backups.`,
    },
    ckb: {
      title: 'سیاسەتی گەڕاندنەوەی پارە و هەڵوەشاندنەوە',
      subtitle: 'ڕوونی تەواو لە چالاککردن، نوێکردنەوە، گەڕاندنەوەی پارە و پاراستنی داتاکانت.',
      body: `## 1. تاقیکردنەوەی بێبەرامبەر پێش پارەدان
پێش هەر پارەدانێک، 14 ڕۆژ تاقیکردنەوەی تەواوت هەیە لەسەر پاکێجی پڕۆفیشناڵ بۆ دڵنیابوون لە گونجانی سیستەمەکە بۆ کارەکەت.

## 2. مەرجەکانی گەڕاندنەوەی پارە
دەتوانیت داوای گەڕاندنەوەی تەواوی پارە بکەیت لە ماوەی 7 ڕۆژدا لە یەکەم چالاککردنی بەپارە ئەگەر کێشەیەکی تەکنیکی گەورە هەبێت و تیمی پشتیوانی لە ماوەی 72 کاتژمێردا چارەسەری نەکات.
- پارەکە لە ماوەی 5 تا 7 ڕۆژی کاردا بە هەمان ڕێگەی پارەدان دەگەڕێنرێتەوە.
- هیچ پارەیەک بەبێ ئاگاداری خۆت و خۆکارانە نابڕدرێت.

## 3. هەڵوەشاندنەوە و داتاکانت
لە هەر کاتێکدا دەتوانیت بەشداریکردن نوێ نەکەیتەوە بەبێ هیچ سزایەک. داتاکانت ناسڕێنەوە و دەتوانیت بیخوێنیتەوە و چاپی بکەیت و کۆپی یەدەگ وەربگریت.`,
    },
  },
};

export function normalizeWhatsappUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '#') return null;
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) return trimmed;
  const digits = trimmed.replace(/[^\d]/g, '');
  if (!digits) return null;
  return `https://wa.me/${digits}`;
}

export function normalizeSocialUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '#' || trimmed.toLowerCase().startsWith('javascript:')) return null;
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) return trimmed;
  if (trimmed.includes('.')) return `https://${trimmed}`;
  return null;
}

const SOCIAL_BRAND_SVGS: Record<string, React.ReactNode> = {
  facebook: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M13.5 21v-8.2h2.75l.42-3.2H13.5V7.55c0-.93.26-1.56 1.59-1.56h1.7V3.13c-.3-.04-1.31-.13-2.49-.13-2.46 0-4.15 1.5-4.15 4.26v2.34H7.35v3.2h2.8V21h3.35z" />
    </svg>
  ),
  instagram: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.5" y="2.5" width="19" height="19" rx="5" />
      <circle cx="12" cy="12" r="4.2" />
      <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
    </svg>
  ),
  telegram: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M21.4 4.3a1 1 0 0 0-1.06-.16L2.9 11.1a.95.95 0 0 0 .06 1.78l4.4 1.46 1.68 5.2a.9.9 0 0 0 1.48.38l2.45-2.36 4.48 3.3a1 1 0 0 0 1.56-.59l2.9-14.8a1 1 0 0 0-.51-1.17zM9.2 14.2l8.5-5.3-6.6 6.7-.35 2.7-1.2-3.7-.35-.4z" />
    </svg>
  ),
  x: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  ),
  linkedin: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M6.94 8.5H3.56V19.5H6.94V8.5ZM5.25 3.5A1.96 1.96 0 1 0 5.28 7.42 1.96 1.96 0 0 0 5.25 3.5ZM20.44 13.02c0-3.22-1.72-4.72-4.01-4.72-1.85 0-2.68 1.02-3.14 1.73V8.5H9.91c.04.95 0 11 0 11h3.38v-6.14c0-.33.02-.66.12-.9.26-.66.86-1.34 1.86-1.34 1.31 0 1.84 1 1.84 2.47V19.5h3.33v-6.48Z" />
    </svg>
  ),
  whatsapp: (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M20.52 3.48A11.82 11.82 0 0 0 12.06 0C5.5 0 .16 5.33.16 11.9c0 2.1.55 4.15 1.6 5.95L0 24l6.33-1.66a11.86 11.86 0 0 0 5.73 1.46h.01c6.56 0 11.9-5.34 11.9-11.9 0-3.18-1.24-6.17-3.45-8.42ZM12.07 21.8h-.01a9.87 9.87 0 0 1-5.04-1.38l-.36-.21-3.76.99 1-3.66-.24-.38a9.86 9.86 0 0 1-1.52-5.26c0-5.46 4.44-9.9 9.92-9.9 2.65 0 5.14 1.03 7.01 2.91a9.84 9.84 0 0 1 2.9 7c0 5.46-4.45 9.89-9.9 9.89Zm5.43-7.42c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.95 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.08-.8.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.22 3.08.15.2 2.1 3.2 5.08 4.49.71.3 1.26.49 1.69.62.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.42.25-.7.25-1.3.17-1.42-.07-.12-.27-.2-.57-.35Z" />
    </svg>
  ),
};

export const SocialIconsBar: React.FC<{
  socialLinks?: Record<string, string>;
  whatsappNumber?: string;
  theme: 'dark' | 'light';
  testId?: string;
  onFallbackContact?: () => void;
}> = ({ socialLinks, whatsappNumber, theme, testId, onFallbackContact }) => {
  const sl = socialLinks || {};
  const items = [
    { key: 'facebook', label: 'Facebook', url: normalizeSocialUrl(sl.facebook) },
    { key: 'instagram', label: 'Instagram', url: normalizeSocialUrl(sl.instagram) },
    { key: 'telegram', label: 'Telegram', url: normalizeSocialUrl(sl.telegram) },
    { key: 'x', label: 'X', url: normalizeSocialUrl(sl.x) },
    { key: 'linkedin', label: 'LinkedIn', url: normalizeSocialUrl(sl.linkedin) },
    { key: 'whatsapp', label: 'WhatsApp', url: normalizeWhatsappUrl(sl.whatsapp || whatsappNumber) },
  ];

  const isDark = theme === 'dark';

  return (
    <div style={{ display: 'flex', gap: 9, flexWrap: 'wrap', alignItems: 'center' }} data-testid={testId}>
      {items.map((item) => {
        const baseStyle: React.CSSProperties = {
          width: 38,
          height: 38,
          borderRadius: '50%',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          textDecoration: 'none',
          padding: 0,
          transition: 'transform 0.18s ease, border-color 0.18s ease, background 0.18s ease',
          background: isDark ? 'rgba(255, 255, 255, 0.1)' : '#f8fafc',
          border: isDark ? '1px solid rgba(201, 154, 59, 0.5)' : '1px solid #cbd5e1',
          color: isDark ? '#f8fafc' : '#0b2142',
          cursor: 'pointer',
        };

        if (item.url) {
          return (
            <a
              key={item.key}
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={item.label}
              title={item.label}
              style={baseStyle}
              data-testid={`social-icon-${item.key}`}
            >
              {SOCIAL_BRAND_SVGS[item.key]}
            </a>
          );
        }

        return (
          <button
            key={item.key}
            type="button"
            onClick={() => onFallbackContact?.()}
            aria-label={item.label}
            title={item.label}
            style={baseStyle}
            data-testid={`social-icon-${item.key}`}
          >
            {SOCIAL_BRAND_SVGS[item.key]}
          </button>
        );
      })}
    </div>
  );
};

export const FloatingLandingWidgets: React.FC<{
  whatsappUrl: string | null;
  whatsappLabel: string;
  whatsappAria: string;
  backToTopLabel: string;
}> = ({ whatsappUrl, whatsappLabel, whatsappAria, backToTopLabel }) => {
  const [showBackToTop, setShowBackToTop] = useState(false);

  useEffect(() => {
    const onScroll = () => setShowBackToTop(window.scrollY > 320);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <>
      {showBackToTop && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          aria-label={backToTopLabel}
          title={backToTopLabel}
          data-testid="landing-back-to-top"
          style={{
            position: 'fixed',
            bottom: 170,
            right: 20,
            zIndex: 901,
            width: 44,
            height: 44,
            borderRadius: '50%',
            border: '2px solid #c99a3b',
            background: '#0b2142',
            color: '#ffffff',
            display: 'grid',
            placeItems: 'center',
            cursor: 'pointer',
            boxShadow: '0 8px 22px rgba(11, 33, 66, 0.35)',
          }}
        >
          <ArrowUp size={20} />
        </button>
      )}

      {whatsappUrl && (
        <a
          href={whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={whatsappAria}
          title={whatsappAria}
          data-testid="landing-floating-whatsapp"
          style={{
            position: 'fixed',
            bottom: 170,
            left: 20,
            zIndex: 900,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            padding: '10px 15px',
            borderRadius: 999,
            background: '#10b981',
            color: '#ffffff',
            fontWeight: 800,
            fontSize: 13.5,
            textDecoration: 'none',
            boxShadow: '0 10px 28px rgba(16, 185, 129, 0.38)',
          }}
        >
          <MessageCircle size={19} />
          <span>{whatsappLabel}</span>
        </a>
      )}
    </>
  );
};

function renderFormattedBody(body: string): React.ReactNode {
  const blocks = body.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  return blocks.map((block, bi) => {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const elements: React.ReactNode[] = [];
    let bullets: string[] = [];

    const flushBullets = (keyPrefix: string) => {
      if (bullets.length > 0) {
        elements.push(
          <ul
            key={`${keyPrefix}-ul`}
            style={{
              margin: '4px 0 0',
              paddingInlineStart: 20,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              color: '#334155',
              fontSize: 14,
              lineHeight: 1.75,
            }}
          >
            {bullets.map((b, idx) => (
              <li key={idx}>{b}</li>
            ))}
          </ul>
        );
        bullets = [];
      }
    };

    lines.forEach((line, li) => {
      if (line.startsWith('## ')) {
        flushBullets(`${bi}-${li}`);
        elements.push(
          <h2 key={`${bi}-${li}-h`} style={{ margin: '4px 0 2px', fontSize: 17.5, fontWeight: 900, color: '#0b2142' }}>
            {line.slice(3).trim()}
          </h2>
        );
      } else if (line.startsWith('- ') || line.startsWith('• ')) {
        bullets.push(line.slice(2).trim());
      } else {
        flushBullets(`${bi}-${li}`);
        elements.push(
          <p key={`${bi}-${li}-p`} style={{ margin: 0, fontSize: 14.5, color: '#334155', lineHeight: 1.85 }}>
            {line}
          </p>
        );
      }
    });
    flushBullets(`${bi}-end`);

    return (
      <section key={bi} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {elements}
      </section>
    );
  });
}

export const LandingLegalPages: React.FC<LandingLegalPagesProps> = ({
  page,
  liveCfg,
  onNavigate,
  onStartTrial,
}) => {
  const { t, dir, language } = useI18n();
  const langKey: 'ar' | 'en' | 'ckb' = language === 'en' ? 'en' : language === 'ckb' ? 'ckb' : 'ar';

  // Contact form state
  const [name, setName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [sentOk, setSentOk] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const contactEmail = liveCfg?.contact_email || 'sales@ledar.iq';
  const contactPhone = liveCfg?.contact_phone || '+964 770 000 0000';
  const whatsappUrl = normalizeWhatsappUrl(liveCfg?.social_links?.whatsapp || liveCfg?.whatsapp_number);

  const handleSocialFallbackContact = () => {
    if (page === 'contact') {
      const inp = document.querySelector<HTMLInputElement>('[data-testid="contact-name-input"]');
      if (inp) {
        inp.scrollIntoView({ behavior: 'smooth', block: 'center' });
        inp.focus();
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } else {
      onNavigate('contact');
    }
  };

  // Merge live CMS legal page text with defaults (Single Source of Truth)
  const savedPageCms = liveCfg?.landing_content?.legal_pages?.[page]?.[langKey] as Partial<LegalPageCmsEntry> | undefined;
  const defPageCms = DEFAULT_LEGAL_PAGES_CMS[page][langKey];
  const resolvedTitle = savedPageCms?.title?.trim() || defPageCms.title;
  const resolvedSubtitle = savedPageCms?.subtitle?.trim() || defPageCms.subtitle;
  const resolvedBody = savedPageCms?.body?.trim() || defPageCms.body;

  const handleContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    setSending(true);
    try {
      await apiRequest('/api/v1/tenants/public/contact/', {
        method: 'POST',
        silentToast: true,
        body: {
          name: name.trim(),
          company_name: companyName.trim(),
          phone: phone.trim(),
          email: email.trim(),
          subject: subject.trim(),
          message: message.trim(),
        },
      });
      setSentOk(true);
      setName('');
      setCompanyName('');
      setPhone('');
      setEmail('');
      setSubject('');
      setMessage('');
    } catch (err) {
      setErrMsg(err instanceof ApiError ? err.message : t('common.error'));
    } finally {
      setSending(false);
    }
  };

  const pageIcon =
    page === 'privacy' ? <ShieldCheck size={24} /> :
    page === 'terms' ? <FileText size={24} /> :
    page === 'refund' ? <RefreshCcw size={24} /> :
    page === 'about' ? <Info size={24} /> :
    <Mail size={24} />;

  return (
    <div className="lp-root" dir={dir} lang={language} data-testid={`landing-legal-page-${page}`}>
      {/* Sticky Navbar */}
      <header className="lp-navbar">
        <div className="lp-container lp-navbar-inner">
          <button
            type="button"
            onClick={() => onNavigate(null)}
            style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', display: 'flex', alignItems: 'center' }}
            aria-label={t('landing.legal.backHome')}
          >
            <BrandLogo variant="light" />
          </button>

          <div className="lp-nav-actions" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <LanguageSwitcher compact />
            <button type="button" className="lp-btn-soft" onClick={() => onNavigate(null)} data-testid="legal-back-home-btn">
              {dir === 'rtl' ? <ArrowRight size={15} /> : <ArrowLeft size={15} />}
              <span>{t('landing.legal.backHome')}</span>
            </button>
            <button type="button" className="lp-btn-teal" onClick={onStartTrial}>
              {t('landing.nav.startTrial')}
            </button>
          </div>
        </div>
      </header>

      {/* Deep Navy Header Band */}
      <section className="lp-hero" style={{ padding: '44px 0 38px' }}>
        <div className="lp-container" style={{ maxWidth: 960 }}>
          <div className="lp-hero-pill" style={{ marginBottom: 14 }}>
            {pageIcon}
            <span>{liveCfg?.platform_name || 'LEDAR | ليدار'}</span>
          </div>
          <h1
            data-testid="legal-page-title"
            style={{ margin: '0 0 10px', fontSize: 'clamp(1.6rem, 3vw, 2.3rem)', fontWeight: 900, color: '#ffffff' }}
          >
            {resolvedTitle}
          </h1>
          <p
            data-testid="legal-page-subtitle"
            style={{ margin: 0, fontSize: 15.5, color: '#cbd5e1', maxWidth: 680, lineHeight: 1.75 }}
          >
            {resolvedSubtitle}
          </p>
        </div>
      </section>

      {/* Main Content */}
      <main className="lp-section" style={{ paddingTop: 36, paddingBottom: 56 }}>
        <div className="lp-container" style={{ maxWidth: 960 }}>
          {page === 'contact' ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 22, alignItems: 'start' }}>
              {/* Contact Form Card */}
              <div className="ref-card ref-card-pad" style={{ padding: 24 }}>
                <h2 style={{ margin: '0 0 6px', fontSize: 19, fontWeight: 900, color: '#0b2142' }}>
                  {t('landing.legal.sendMessageTitle')}
                </h2>
                <p style={{ margin: '0 0 18px', fontSize: 13.5, color: '#64748b', lineHeight: 1.7 }} data-testid="legal-page-body">
                  {resolvedBody}
                </p>

                {sentOk ? (
                  <div
                    data-testid="contact-form-success"
                    style={{
                      padding: 20,
                      borderRadius: 14,
                      background: '#f0fdf4',
                      border: '1px solid #bbf7d0',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                      alignItems: 'center',
                      textAlign: 'center',
                    }}
                  >
                    <CheckCircle2 size={38} color="#059669" />
                    <strong style={{ fontSize: 16, color: '#065f46' }}>{t('landing.legal.contactSuccessTitle')}</strong>
                    <p style={{ margin: 0, fontSize: 13.5, color: '#047857' }}>{t('landing.legal.contactSuccessDesc')}</p>
                    <button type="button" className="btn-ref-outline" onClick={() => setSentOk(false)}>
                      {t('landing.legal.sendAnother')}
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleContactSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {errMsg && <div className="alert alert-error" style={{ margin: 0 }}>{errMsg}</div>}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                      <div className="field" style={{ marginBottom: 0 }}>
                        <label className="field-label">{t('landing.legal.fieldName')} *</label>
                        <input className="input" value={name} onChange={(e) => setName(e.target.value)} required data-testid="contact-name-input" />
                      </div>
                      <div className="field" style={{ marginBottom: 0 }}>
                        <label className="field-label">{t('landing.legal.fieldCompany')}</label>
                        <input className="input" value={companyName} onChange={(e) => setCompanyName(e.target.value)} data-testid="contact-company-input" />
                      </div>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
                      <div className="field" style={{ marginBottom: 0 }}>
                        <label className="field-label">{t('landing.legal.fieldPhone')} *</label>
                        <input className="input" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0770xxxxxxx" data-testid="contact-phone-input" />
                      </div>
                      <div className="field" style={{ marginBottom: 0 }}>
                        <label className="field-label">{t('landing.legal.fieldEmail')}</label>
                        <input type="email" className="input" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.iq" data-testid="contact-email-input" />
                      </div>
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label">{t('landing.legal.fieldSubject')}</label>
                      <input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} data-testid="contact-subject-input" />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="field-label">{t('landing.legal.fieldMessage')} *</label>
                      <textarea className="input" rows={4} value={message} onChange={(e) => setMessage(e.target.value)} required data-testid="contact-message-input" />
                    </div>
                    <button type="submit" className="lp-btn-teal" style={{ width: '100%', justifyContent: 'center', marginTop: 4 }} disabled={sending} data-testid="contact-submit-btn">
                      <Send size={15} />
                      <span>{sending ? t('landing.trial.submitting') : t('landing.legal.sendBtn')}</span>
                    </button>
                  </form>
                )}
              </div>

              {/* Direct Contact Channels from PlatformSettings */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div className="ref-card ref-card-pad" style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <h3 style={{ margin: 0, fontSize: 17, fontWeight: 900, color: '#0b2142' }}>
                    {t('landing.legal.directChannels')}
                  </h3>

                  <a
                    href={`mailto:${contactEmail}`}
                    style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12, borderRadius: 12, background: '#f8fafc', border: '1px solid #e2e8f0', textDecoration: 'none', color: '#0b2142' }}
                  >
                    <span style={{ width: 40, height: 40, borderRadius: 10, background: '#e0f2fe', color: '#0369a1', display: 'grid', placeItems: 'center' }}>
                      <Mail size={19} />
                    </span>
                    <div>
                      <div style={{ fontSize: 12, color: '#64748b', fontWeight: 700 }}>{t('landing.legal.supportEmail')}</div>
                      <strong dir="ltr" style={{ fontSize: 14 }}>{contactEmail}</strong>
                    </div>
                  </a>

                  <a
                    href={`tel:${contactPhone.replace(/\s+/g, '')}`}
                    style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12, borderRadius: 12, background: '#f8fafc', border: '1px solid #e2e8f0', textDecoration: 'none', color: '#0b2142' }}
                  >
                    <span style={{ width: 40, height: 40, borderRadius: 10, background: '#fef3c7', color: '#b45309', display: 'grid', placeItems: 'center' }}>
                      <Phone size={19} />
                    </span>
                    <div>
                      <div style={{ fontSize: 12, color: '#64748b', fontWeight: 700 }}>{t('landing.legal.supportPhone')}</div>
                      <strong dir="ltr" style={{ fontSize: 14 }}>{contactPhone}</strong>
                    </div>
                  </a>

                  {whatsappUrl && (
                    <a
                      href={whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12, borderRadius: 12, background: '#ecfdf5', border: '1px solid #a7f3d0', textDecoration: 'none', color: '#065f46' }}
                      data-testid="contact-whatsapp-link"
                    >
                      <span style={{ width: 40, height: 40, borderRadius: 10, background: '#10b981', color: '#ffffff', display: 'grid', placeItems: 'center' }}>
                        <MessageCircle size={19} />
                      </span>
                      <div>
                        <div style={{ fontSize: 12, color: '#047857', fontWeight: 700 }}>{t('landing.legal.whatsappDirect')}</div>
                        <strong dir="ltr" style={{ fontSize: 14 }}>{liveCfg?.whatsapp_number || contactPhone}</strong>
                      </div>
                    </a>
                  )}

                  <div style={{ marginTop: 4 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 800, color: '#475569', marginBottom: 10 }}>
                      {t('landing.legal.followUs')}
                    </div>
                    <SocialIconsBar
                      socialLinks={liveCfg?.social_links}
                      whatsappNumber={liveCfg?.whatsapp_number}
                      theme="light"
                      testId="contact-social-icons"
                      onFallbackContact={handleSocialFallbackContact}
                    />
                  </div>
                </div>

                <div className="ref-card ref-card-pad" style={{ padding: 20, background: 'linear-gradient(135deg, #0b2142 0%, #103263 100%)', color: '#fff' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                    <Building2 size={18} color="#c99a3b" />
                    <strong style={{ fontSize: 15 }}>{t('landing.ctaBanner.title')}</strong>
                  </div>
                  <p style={{ margin: '0 0 14px', fontSize: 13, color: '#cbd5e1', lineHeight: 1.65 }}>
                    {t('landing.ctaBanner.subtitle')}
                  </p>
                  <button type="button" className="lp-btn-teal" style={{ width: '100%', justifyContent: 'center' }} onClick={onStartTrial}>
                    {t('landing.nav.startTrial')}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <article className="ref-card ref-card-pad" style={{ padding: '28px 30px', display: 'flex', flexDirection: 'column', gap: 22 }} data-testid="legal-page-body">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, paddingBottom: 14, borderBottom: '1px solid #e2e8f0' }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {(['about', 'contact', 'privacy', 'terms', 'refund'] as LegalPageSlug[]).map((slug) => (
                    <button
                      key={slug}
                      type="button"
                      className={slug === page ? 'btn-ref-teal' : 'btn-ref-outline'}
                      style={{ padding: '5px 10px', fontSize: 12 }}
                      onClick={() => onNavigate(slug)}
                    >
                      {t(`landing.legal.nav_${slug}`)}
                    </button>
                  ))}
                </div>
              </div>

              {renderFormattedBody(resolvedBody)}
            </article>
          )}
        </div>
      </main>

      {/* Clean Footer (only legal & contact links — no duplicated top nav links) */}
      <footer className="lp-footer">
        <div className="lp-container lp-footer-inner">
          <div className="lp-footer-brand">
            <div className="lp-footer-logo-box">
              <BrandLogo variant="light" />
            </div>
            <div>
              <div className="lp-footer-title">{t('landing.footer.brandTitle')}</div>
              <div className="lp-footer-sub">{t('landing.footer.brandSub')}</div>
            </div>
          </div>

          <div className="lp-footer-links">
            {(['about', 'contact', 'privacy', 'terms', 'refund'] as LegalPageSlug[]).map((slug) => (
              <button
                key={slug}
                type="button"
                className="lp-footer-login-link"
                onClick={() => onNavigate(slug)}
                style={{ fontWeight: slug === page ? 800 : 500, color: slug === page ? '#2dd4bf' : undefined }}
              >
                {t(`landing.legal.nav_${slug}`)}
              </button>
            ))}
          </div>
        </div>
        <div className="lp-container" style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid rgba(255,255,255,0.1)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div style={{ fontSize: 12.5, color: '#94a3b8' }}>
            {contactEmail} • <span dir="ltr">{contactPhone}</span>
          </div>
          <SocialIconsBar
            socialLinks={liveCfg?.social_links}
            whatsappNumber={liveCfg?.whatsapp_number}
            theme="dark"
            testId="legal-footer-socials"
            onFallbackContact={handleSocialFallbackContact}
          />
        </div>
      </footer>

      <FloatingLandingWidgets
        whatsappUrl={whatsappUrl}
        whatsappLabel={t('landing.legal.whatsappFloatLabel')}
        whatsappAria={t('landing.legal.whatsappDirect')}
        backToTopLabel={t('landing.legal.backToTop')}
      />
    </div>
  );
};
