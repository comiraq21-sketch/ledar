import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  FileText,
  Globe,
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

export type LegalPageSlug = 'privacy' | 'terms' | 'refund' | 'contact' | 'about';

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
  onOpenLogin: () => void;
  onStartTrial: () => void;
}

interface DocSection {
  heading: string;
  paragraphs: string[];
  bullets?: string[];
}

interface DocContent {
  title: string;
  subtitle: string;
  updatedLabel: string;
  sections: DocSection[];
}

const LEGAL_DOCS: Record<'privacy' | 'terms' | 'refund' | 'about', Record<'ar' | 'en' | 'ckb', DocContent>> = {
  privacy: {
    ar: {
      title: 'سياسة الخصوصية',
      subtitle: 'نلتزم في LEDAR | ليدار بحماية بيانات شركتك ومعاملاتك المالية بأعلى معايير الأمان والعزل التام.',
      updatedLabel: 'آخر تحديث: 2026',
      sections: [
        {
          heading: '1. البيانات التي نجمعها',
          paragraphs: [
            'عند إنشاء حساب تجريبي أو تفعيل اشتراك لشركتك في نظام LEDAR، نقوم بجمع بيانات التعريف الأساسية فقط: اسم الشركة، اسم المالك، البريد الإلكتروني، رقم الهاتف، وبيانات التشغيل المحاسبية التي تدخلها داخل حسابك.',
          ],
        },
        {
          heading: '2. عزل البيانات وحمايتها',
          paragraphs: [
            'بيانات كل شركة معزولة منطقياً بالكامل عن باقي الشركات المشتركة على المنصة (Multi-Tenant Isolation). لا يمكن لأي شركة أخرى الاطلاع على فواتيرك أو عملائك أو تقاريرك المالية.',
          ],
          bullets: [
            'تشفير الاتصال بالكامل عبر بروتوكول HTTPS/TLS.',
            'نسخ احتياطي دوري تلقائي مع إمكانية تحميل نسختك الاحتياطية في أي وقت.',
            'سجل تدقيق شامل يسجل كل عملية مالية وإدارية مع المستخدم والوقت.',
          ],
        },
        {
          heading: '3. استخدام البيانات وعدم مشاركتها',
          paragraphs: [
            'نستخدم بياناتك فقط لتشغيل النظام وتقديم الدعم الفني وتنبيهات الاشتراك. لا نبيع أو نؤجّر أو نشارك بياناتك المحاسبية مع أي طرف ثالث لأغراض تسويقية أو تجارية إطلاقاً.',
          ],
        },
        {
          heading: '4. حقوقك في بياناتك',
          paragraphs: [
            'تبقى المالك الحصري لجميع بياناتك. يمكنك تصدير تقاريرك ونسخك الاحتياطية في أي وقت، كما يمكنك طلب حذف حساب شركتك بشكل كامل عند الرغبة.',
          ],
        },
      ],
    },
    en: {
      title: 'Privacy Policy',
      subtitle: 'At LEDAR, we protect your company data and financial records with strict multi-tenant isolation and security.',
      updatedLabel: 'Last updated: 2026',
      sections: [
        {
          heading: '1. Information We Collect',
          paragraphs: [
            'When you start a free trial or activate a subscription on LEDAR, we collect essential account details including company name, owner name, email address, phone number, and the business records you enter in your workspace.',
          ],
        },
        {
          heading: '2. Data Isolation & Security',
          paragraphs: [
            'Every company workspace is strictly isolated from all other tenants on the platform. No other customer can access your invoices, contacts, inventory, or financial reports.',
          ],
          bullets: [
            'End-to-end encrypted HTTPS/TLS connections.',
            'Automated scheduled backups with on-demand export capability.',
            'Comprehensive audit logs tracking every financial and administrative action.',
          ],
        },
        {
          heading: '3. How We Use Your Data',
          paragraphs: [
            'Your data is used solely to operate the ERP service, provide technical support, and deliver subscription notices. We never sell, rent, or share your financial data with third parties.',
          ],
        },
        {
          heading: '4. Your Data Ownership',
          paragraphs: [
            'You retain 100% ownership of your business records. You may export reports and backups at any time or request full account deletion.',
          ],
        },
      ],
    },
    ckb: {
      title: 'سیاسەتی تایبەتمەندی',
      subtitle: 'لە LEDAR | لیدار پابەندین بە پاراستنی داتای کۆمپانیا و مامەڵە داراییەکانت بە بەرزترین ئاستی ئاسایش.',
      updatedLabel: 'دوایین نوێکردنەوە: 2026',
      sections: [
        {
          heading: '1. ئەو زانیارییانەی کۆی دەکەینەوە',
          paragraphs: [
            'لە کاتی دروستکردنی هەژماری تاقیکردنەوە یان چالاککردنی بەشداری لە LEDAR، تەنها زانیاری سەرەکی کۆدەکەینەوە: ناوی کۆمپانیا، ناوی خاوەنکار، ئیمەیڵ، ژمارەی مۆبایل، و تۆمارە ژمێریارییەکانی ناو هەژمارەکەت.',
          ],
        },
        {
          heading: '2. جیاکردنەوە و پاراستنی داتا',
          paragraphs: [
            'داتای هەر کۆمپانیایەک بە تەواوی لە کۆمپانیاکانی تر جیاکراوەتەوە. هیچ کۆمپانیایەکی تر ناتوانێت پسوولە و کڕیار و ڕاپۆرتەکانت ببینێت.',
          ],
          bullets: [
            'کۆدکردنی تەواوی پەیوەندی بە HTTPS/TLS.',
            'کۆپی یەدەگی خۆکارانە بە بەردەوامی لەگەڵ توانای داگرتن لە هەر کاتێکدا.',
            'تۆماری وردبینی تەواو بۆ هەموو کردارە دارایی و کارگێڕییەکان.',
          ],
        },
        {
          heading: '3. بەکارهێنانی زانیاری',
          paragraphs: [
            'داتاکانت تەنها بۆ کارپێکردنی سیستەم و پشتیوانی تەکنیکی بەکاردێن. هەرگیز داتای دارایی کۆمپانیاکەت نافرۆشین و لەگەڵ لایەنی سێیەم هاوبەشی ناکەین.',
          ],
        },
        {
          heading: '4. مافی خاوەندارێتی داتا',
          paragraphs: [
            'تۆ خاوەنی سەدا سەدی داتاکانتیت و دەتوانیت لە هەر کاتێکدا ڕاپۆرت و کۆپی یەدەگ دەربکەیت یان داوای سڕینەوەی هەژمارەکەت بکەیت.',
          ],
        },
      ],
    },
  },
  terms: {
    ar: {
      title: 'شروط الاستخدام',
      subtitle: 'القواعد المنظمة لاستخدام منصة LEDAR | ليدار المحاسبية السحابية واشتراكات الشركات.',
      updatedLabel: 'آخر تحديث: 2026',
      sections: [
        {
          heading: '1. نطاق الخدمة والترخيص',
          paragraphs: [
            'تمنحك منصة LEDAR ترخيصاً غير حصري لاستخدام النظام السحابي لإدارة المبيعات والمشتريات والمخزون والمحاسبة وفق حدود الباقة المختارة (عدد الفروع والمستخدمين ومزايا الذكاء الاصطناعي).',
          ],
        },
        {
          heading: '2. التجربة المجانية والاشتراكات',
          paragraphs: [
            'يحصل كل عميل جديد على تجربة مجانية لمدة 14 يوماً على الباقة الاحترافية دون الحاجة لبطاقة دفع. بعد انتهاء التجربة أو الاشتراك، تتوفر فترة سماح لمدة 7 أيام ثم ينتقل الحساب إلى وضع «القراءة فقط» حتى التجديد.',
          ],
        },
        {
          heading: '3. مسؤولية الحساب والصلاحيات',
          paragraphs: [
            'يتحمل مالك الشركة مسؤولية حفظ سرية كلمات المرور وتحديد صلاحيات المستخدمين داخل شركته، والتأكد من دقة القيود والمستندات المرحلة وفق القوانين المحلية المعمول بها.',
          ],
        },
        {
          heading: '4. الاستخدام المشروع والتوقف المؤقت',
          paragraphs: [
            'يُحظر إساءة استخدام المنصة أو محاولة الوصول غير المصرح به إلى بيانات شركات أخرى. تحتفظ إدارة المنصة بحق إيقاف أي حساب يخالف شروط الاستخدام مع إشعار مالك الشركة.',
          ],
        },
      ],
    },
    en: {
      title: 'Terms of Service',
      subtitle: 'Terms governing your use of the LEDAR cloud accounting ERP platform and company subscriptions.',
      updatedLabel: 'Last updated: 2026',
      sections: [
        {
          heading: '1. Service Scope & License',
          paragraphs: [
            'LEDAR grants your organization a non-exclusive license to use our cloud ERP for sales, purchasing, inventory, and double-entry accounting within your selected plan limits (branches, users, and AI features).',
          ],
        },
        {
          heading: '2. Free Trial & Subscriptions',
          paragraphs: [
            'New companies receive a 14-day free trial on the Pro plan with no credit card required. Upon expiration, a 7-day grace period applies, after which the account enters Read-Only mode until renewed—your data remains intact and exportable.',
          ],
        },
        {
          heading: '3. Account & Permissions Responsibility',
          paragraphs: [
            'The company owner is responsible for safeguarding credentials, assigning staff roles/permissions, and ensuring compliance of posted financial documents with local accounting regulations.',
          ],
        },
        {
          heading: '4. Acceptable Use',
          paragraphs: [
            'Any attempt to abuse the service or gain unauthorized access to other tenants is strictly prohibited and may result in account suspension.',
          ],
        },
      ],
    },
    ckb: {
      title: 'مەرجەکانی بەکارهێنان',
      subtitle: 'یاسا و مەرجەکانی بەکارهێنانی پلاتفۆرمی ژمێریاری LEDAR | لیدار و بەشداریکردنی کۆمپانیاکان.',
      updatedLabel: 'دوایین نوێکردنەوە: 2026',
      sections: [
        {
          heading: '1. مەودای خزمەتگوزاری',
          paragraphs: [
            'پلاتفۆرمی LEDAR مۆڵەتی بەکارهێنانی سیستەمەکەت پێ دەدات بۆ بەڕێوەبردنی فرۆشتن، کڕین، کۆگا و ژمێریاری بەپێی سنووری پاکێجە هەڵبژێردراوەکەت.',
          ],
        },
        {
          heading: '2. تاقیکردنەوەی بێبەرامبەر و بەشداریکردن',
          paragraphs: [
            'هەر کۆمپانیایەکی نوێ 14 ڕۆژ تاقیکردنەوەی بێبەرامبەری هەیە بەبێ کارتی پارەدان. دوای تەواوبوونی ماوەکە، 7 ڕۆژ ماوەی لێخۆشبوون هەیە و پاشان هەژمار دەچێتە دۆخی تەنها خوێندنەوە تا نوێ دەکرێتەوە.',
          ],
        },
        {
          heading: '3. بەرپرسیارێتی هەژمار و دەسەڵاتەکان',
          paragraphs: [
            'خاوەنی کۆمپانیا بەرپرسیارە لە پاراستنی وشەی نهێنی و دیاریکردنی دەسەڵاتی بەکارهێنەرانی ناو کۆمپانیاکەی و دروستی بەڵگەنامە تۆمارکراوەکان.',
          ],
        },
        {
          heading: '4. بەکارهێنانی یاسایی',
          paragraphs: [
            'هەر هەوڵێک بۆ خراپ بەکارهێنانی سیستەم یان دەستگەیشتنی نایاسایی بە داتای کۆمپانیاکانی تر قەدەغەیە و دەبێتە هۆی ڕاگرتنی هەژمار.',
          ],
        },
      ],
    },
  },
  refund: {
    ar: {
      title: 'سياسة الاسترجاع وإلغاء الاشتراك',
      subtitle: 'شفافية كاملة في التفعيل والتجديد والاسترجاع وحماية بياناتك بعد الإلغاء.',
      updatedLabel: 'آخر تحديث: 2026',
      sections: [
        {
          heading: '1. التجربة المجانية قبل الدفع',
          paragraphs: [
            'نمنحك 14 يوماً مجانياً كاملاً لتجربة جميع مزايا الباقة الاحترافية والتأكد من ملاءمة النظام لعملك قبل سداد أي مبلغ.',
          ],
        },
        {
          heading: '2. شروط الاسترجاع',
          paragraphs: [
            'يمكن طلب استرجاع كامل قيمة الاشتراك خلال 7 أيام من تاريخ أول تفعيل مدفوع في حال وجود عيب تقني جوهري يمنع استخدام النظام ولم يتم حله من فريق الدعم خلال 72 ساعة.',
          ],
          bullets: [
            'يتم فحص طلب الاسترجاع وإتمامه عبر نفس وسيلة الدفع المتفق عليها خلال 5 إلى 7 أيام عمل.',
            'عمليات الترقية والتجديد اليدوية لا تُخصم تلقائياً ولا توجد أي رسوم مخفية.',
          ],
        },
        {
          heading: '3. إلغاء الاشتراك ومصير بياناتك',
          paragraphs: [
            'يمكنك عدم تجديد اشتراكك في أي وقت دون أي غرامات. عند انتهاء المدة لا تُحذف بياناتك؛ يبقى حسابك متاحاً للقراءة والطباعة وتصدير التقارير والنسخ الاحتياطية.',
          ],
        },
      ],
    },
    en: {
      title: 'Refund & Cancellation Policy',
      subtitle: 'Full transparency for activation, renewals, refunds, and keeping your data safe after cancellation.',
      updatedLabel: 'Last updated: 2026',
      sections: [
        {
          heading: '1. Try Free Before You Pay',
          paragraphs: [
            'Every new company gets a full 14-day free trial on the Pro plan so you can verify LEDAR fits your workflow before making any payment.',
          ],
        },
        {
          heading: '2. Refund Eligibility',
          paragraphs: [
            'A full refund may be requested within 7 days of your first paid activation if a critical technical issue prevents normal use and remains unresolved by our support team within 72 hours.',
          ],
          bullets: [
            'Approved refunds are processed via your original payment method within 5–7 business days.',
            'Manual renewals never auto-charge your card and carry zero hidden fees.',
          ],
        },
        {
          heading: '3. Cancellation & Your Data',
          paragraphs: [
            'You may choose not to renew at any time with zero penalties. Your accounting data is never locked away—your account stays accessible in Read-Only mode for viewing, printing, and downloading backups.',
          ],
        },
      ],
    },
    ckb: {
      title: 'سیاسەتی گەڕاندنەوەی پارە و هەڵوەشاندنەوە',
      subtitle: 'ڕوونی تەواو لە چالاککردن، نوێکردنەوە، گەڕاندنەوەی پارە و پاراستنی داتاکانت.',
      updatedLabel: 'دوایین نوێکردنەوە: 2026',
      sections: [
        {
          heading: '1. تاقیکردنەوەی بێبەرامبەر پێش پارەدان',
          paragraphs: [
            'پێش هەر پارەدانێک، 14 ڕۆژ تاقیکردنەوەی تەواوت هەیە لەسەر پاکێجی پڕۆفیشناڵ بۆ دڵنیابوون لە گونجانی سیستەمەکە بۆ کارەکەت.',
          ],
        },
        {
          heading: '2. مەرجەکانی گەڕاندنەوەی پارە',
          paragraphs: [
            'دەتوانیت داوای گەڕاندنەوەی تەواوی پارە بکەیت لە ماوەی 7 ڕۆژدا لە یەکەم چالاککردنی بەپارە ئەگەر کێشەیەکی تەکنیکی گەورە هەبێت و تیمی پشتیوانی لە ماوەی 72 کاتژمێردا چارەسەری نەکات.',
          ],
          bullets: [
            'پارەکە لە ماوەی 5 تا 7 ڕۆژی کاردا بە هەمان ڕێگەی پارەدان دەگەڕێنرێتەوە.',
            'هیچ پارەیەک بەبێ ئاگاداری خۆت و خۆکارانە نابڕدرێت.',
          ],
        },
        {
          heading: '3. هەڵوەشاندنەوە و داتاکانت',
          paragraphs: [
            'لە هەر کاتێکدا دەتوانیت بەشداریکردن نوێ نەکەیتەوە بەبێ هیچ سزایەک. داتاکانت ناسڕێنەوە و دەتوانیت بیخوێنیتەوە و چاپی بکەیت و کۆپی یەدەگ وەربگریت.',
          ],
        },
      ],
    },
  },
  about: {
    ar: {
      title: 'من نحن — LEDAR | ليدار',
      subtitle: 'نظام محاسبة وإدارة أعمال عراقي متكامل، صُمم ليكون دقيقاً وسريعاً وسهل الاستخدام لكل شركة ومتجر.',
      updatedLabel: 'رؤيتنا ورسالتنا',
      sections: [
        {
          heading: 'لماذا أنشأنا ليدار؟',
          paragraphs: [
            'جاءت فكرة LEDAR | ليدار لحل مشكلة حقيقية تواجه الشركات والمتاجر في العراق والمنطقة: التشتت بين برامج مبيعات منفصلة وملفات إكسل ودفاتر ورقية تسبب فروقاً في الذمم والمخزون.',
          ],
        },
        {
          heading: 'ما الذي يميزنا؟',
          paragraphs: [
            'نبني نظاماً يجمع بين الدقة المحاسبية المزدوجة (Double-Entry) والواجهة العربية البسيطة والسريعة التي تعمل على الحاسوب والهاتف بسلاسة.',
          ],
          bullets: [
            'دعم كامل للدينار العراقي والدولار الأمريكي مع سعر صرف موثق لكل معاملة.',
            'دعم ثلاث لغات أصيلة: العربية، الإنجليزية، والكردية السورانية.',
            'فروع ومخازن متعددة، كاشير POS، وحدات بالكارتون والقطعة، رواتب وصلاحيات، ومساعد ذكي مدمج.',
            'إعداد وتدريب ودعم فني مباشر باللغة العربية.',
          ],
        },
        {
          heading: 'التزامنا تجاه عملائنا',
          paragraphs: [
            'نطور النظام باستمرار بناءً على احتياجات المحاسبين وأصحاب الشركات الفعليين، مع ضمان استقرار الخدمة، أمان البيانات، وشفافية الأسعار.',
          ],
        },
      ],
    },
    en: {
      title: 'About Us — LEDAR',
      subtitle: 'An integrated cloud accounting and business ERP built for precision, speed, and simplicity.',
      updatedLabel: 'Our Vision & Mission',
      sections: [
        {
          heading: 'Why We Built LEDAR',
          paragraphs: [
            'LEDAR was created to solve a real everyday challenge for growing businesses: fragmented sales apps, error-prone spreadsheets, and mismatched balances across branches and warehouses.',
          ],
        },
        {
          heading: 'What Sets Us Apart',
          paragraphs: [
            'We combine strict double-entry accounting accuracy with an effortless modern interface that works seamlessly on desktop and mobile.',
          ],
          bullets: [
            'Full multi-currency support (IQD & USD) with documented exchange rates.',
            'Native trilingual experience: Arabic, English, and Sorani Kurdish.',
            'Multi-branch inventory, fast POS, carton/piece units, HR & permissions, and built-in AI assistant.',
            'Dedicated onboarding, training, and responsive local support.',
          ],
        },
        {
          heading: 'Our Commitment',
          paragraphs: [
            'We continuously evolve LEDAR alongside real accountants and business owners—delivering reliability, security, and transparent pricing.',
          ],
        },
      ],
    },
    ckb: {
      title: 'دەربارەی ئێمە — LEDAR | لیدار',
      subtitle: 'سیستەمێکی تەواوی ژمێریاری و بەڕێوەبردنی کارەکان، دروستکراوە بۆ وردی، خێرایی و ئاسانی بەکارهێنان.',
      updatedLabel: 'دیدگا و ئامانجمان',
      sections: [
        {
          heading: 'بۆچی لیدارمان دروست کرد؟',
          paragraphs: [
            'LEDAR | لیدار دروست کرا بۆ چارەسەرکردنی کێشەی پەرشوبڵاوی نێوان بەرنامەی جیاواز و فایلەکانی ئێکسل کە دەبێتە هۆی جیاوازی لە قەرز و کۆگادا.',
          ],
        },
        {
          heading: 'چی ئێمە جیا دەکاتەوە؟',
          paragraphs: [
            'وردی ژمێریاری دوولایەنەمان لەگەڵ ڕووکارێکی ئاسان و خێرا کۆکردووەتەوە کە لەسەر کۆمپیوتەر و مۆبایل بە تەواوی کار دەکات.',
          ],
          bullets: [
            'پشتگیری تەواوی دیناری عێراقی و دۆلاری ئەمریکی بە نرخی گۆڕینەوەی تۆمارکراو.',
            'سێ زمانی تەواو: کوردی سۆرانی، عەرەبی و ئینگلیزی.',
            'لق و کۆگای فرە، کاشێری POS، یەکەی کارتۆن و دانە، مووچە و دەسەڵاتەکان، و یاریدەدەری زیرەک.',
            'ڕاهێنان و پشتیوانی تەکنیکی ڕاستەوخۆ.',
          ],
        },
        {
          heading: 'پابەندبوونمان',
          paragraphs: [
            'بە بەردەوامی سیستەمەکە پەرە پێدەدەین بەپێی پێداویستی ژمێریاران و خاوەن کۆمپانیاکان، لەگەڵ گەرەنتی سەقامگیری و ئاسایشی داتا.',
          ],
        },
      ],
    },
  },
};

export function normalizeWhatsappUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  const digits = trimmed.replace(/[^\d]/g, '');
  if (!digits) return null;
  return `https://wa.me/${digits}`;
}

export const LandingLegalPages: React.FC<LandingLegalPagesProps> = ({
  page,
  liveCfg,
  onNavigate,
  onOpenLogin,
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
  const socialLinks = liveCfg?.social_links || {};

  const activeSocials = [
    { key: 'facebook', label: 'Facebook', url: socialLinks.facebook },
    { key: 'instagram', label: 'Instagram', url: socialLinks.instagram },
    { key: 'telegram', label: 'Telegram', url: socialLinks.telegram },
    { key: 'whatsapp', label: 'WhatsApp', url: normalizeWhatsappUrl(socialLinks.whatsapp) || '' },
    { key: 'x', label: 'X', url: socialLinks.x },
    { key: 'linkedin', label: 'LinkedIn', url: socialLinks.linkedin },
  ].filter((s) => Boolean(s.url && s.url.trim()));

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

  const doc = page === 'contact' ? null : LEGAL_DOCS[page][langKey];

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
          <h1 style={{ margin: '0 0 10px', fontSize: 'clamp(1.6rem, 3vw, 2.3rem)', fontWeight: 900, color: '#ffffff' }}>
            {page === 'contact' ? t('landing.legal.contactTitle') : doc?.title}
          </h1>
          <p style={{ margin: 0, fontSize: 15.5, color: '#cbd5e1', maxWidth: 680, lineHeight: 1.75 }}>
            {page === 'contact' ? t('landing.legal.contactSubtitle') : doc?.subtitle}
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
                <p style={{ margin: '0 0 18px', fontSize: 13.5, color: '#64748b' }}>
                  {t('landing.legal.sendMessageSub')}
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

                  {activeSocials.length > 0 && (
                    <div style={{ marginTop: 4 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 800, color: '#475569', marginBottom: 8 }}>
                        {t('landing.legal.followUs')}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        {activeSocials.map((s) => (
                          <a
                            key={s.key}
                            href={s.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn-ref-outline"
                            style={{ textDecoration: 'none', padding: '6px 12px', fontSize: 12.5 }}
                          >
                            <Globe size={13} /> {s.label}
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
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
            <article className="ref-card ref-card-pad" style={{ padding: '28px 30px', display: 'flex', flexDirection: 'column', gap: 22 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, paddingBottom: 14, borderBottom: '1px solid #e2e8f0' }}>
                <span className="pill-badge pill-blue">{doc?.updatedLabel}</span>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {(['about', 'privacy', 'terms', 'refund', 'contact'] as LegalPageSlug[]).map((slug) => (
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

              {doc?.sections.map((sec, idx) => (
                <section key={idx} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <h2 style={{ margin: 0, fontSize: 17.5, fontWeight: 900, color: '#0b2142' }}>{sec.heading}</h2>
                  {sec.paragraphs.map((p, pi) => (
                    <p key={pi} style={{ margin: 0, fontSize: 14.5, color: '#334155', lineHeight: 1.85 }}>
                      {p}
                    </p>
                  ))}
                  {sec.bullets && (
                    <ul style={{ margin: '4px 0 0', paddingInlineStart: 20, display: 'flex', flexDirection: 'column', gap: 6, color: '#334155', fontSize: 14, lineHeight: 1.75 }}>
                      {sec.bullets.map((b, bi) => (
                        <li key={bi}>{b}</li>
                      ))}
                    </ul>
                  )}
                </section>
              ))}
            </article>
          )}
        </div>
      </main>

      {/* Footer */}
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
            <button type="button" className="lp-footer-login-link" onClick={onOpenLogin}>
              {t('landing.nav.login')}
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
