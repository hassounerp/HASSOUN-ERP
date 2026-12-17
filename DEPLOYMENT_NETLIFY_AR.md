# نشر HASSOUN ERP على Netlify Free

## المتطلبات
- حساب Netlify على الخطة المجانية دون إضافة بطاقة أو تفعيل شراء Credits.
- مستودع GitHub الشخصي `hassounerp/HASSOUN-ERP`.
- مشروع Neon PostgreSQL موجود.

## إعداد المشروع
- فرع التطوير الحالي: `feat/central-erp-production-readiness`؛ لا يتم النشر إلى الموقع الحي قبل اجتياز الاختبارات ومراجعة الدمج.
- ملف `netlify.toml` يحدد مجلد النشر `app/` ودالة Express في `netlify/functions/api.js`.
- أمر البناء يثبت اعتماديات الإنتاج ويطبق ترحيلات PostgreSQL. لا تبدأ أول Deploy قبل ضبط `DATABASE_URL`.

## متغيرات Netlify
من Project configuration → Environment variables أضف:
- `DATABASE_URL`: رابط اتصال Neon PostgreSQL، سري، ويجب أن يكون متاحاً لـ Build وFunctions.
- `HS_BOOTSTRAP_TOKEN`: رمز عشوائي سري لا يقل عن 32 حرفاً، متاح لـ Functions. لا تضعه في Git أو عنوان URL.
- `APP_ORIGIN`: يفضّل ضبطه صراحةً على عنوان الموقع المنشور `https://اسم-الموقع.netlify.app` في إعدادات Production وDeploy Previews عند الحاجة. إذا لم يُضبط، يستخدم الخادم `DEPLOY_PRIME_URL` أولاً لمعاينات النشر ثم `URL` للموقع الأساسي.
- `NODE_ENV=production` و`TRUST_PROXY=true` و`SESSION_HOURS=10` مضبوطة في netlify.toml.

## إنشاء المدير الأول
1. بعد نجاح النشر افتح `https://اسم-الموقع.netlify.app/setup.html`.
2. تأكد أن الصفحة تعرض أن النظام جديد ولا يوجد مدير.
3. أدخل قيمة `HS_BOOTSTRAP_TOKEN` التي أعددتها في Netlify، واسم المدير، وكلمة مرور قوية بطول 16 حرفاً على الأقل.
4. بعد نجاح الإنشاء احذف `HS_BOOTSTRAP_TOKEN` من Environment variables ثم أعد نشر الموقع. المسار يرفض إنشاء مدير إذا كان أي مستخدم موجوداً، ويستخدم قفلاً داخل PostgreSQL لمنع عمليتي تأسيس متزامنتين.
5. افتح الصفحة الرئيسية وسجل الدخول. لا تستخدم بيانات اعتماد ضعيفة أو منشورة في المحادثات.

## حدود الأمان والتشغيل
- لا ترسل `DATABASE_URL` أو `HS_BOOTSTRAP_TOKEN` أو كلمات المرور في المحادثة أو GitHub.
- لا تفعّل Auto-recharge أو أي خطة مدفوعة. إذا طلب Netlify بطاقة، أوقف العملية.
- هذه الحزمة تنشر الواجهة وAPI على Netlify، لكنها لا تثبت وحدها أن كل وحدات الواجهة متصلة بالمزامنة المركزية؛ يلزم اختبار الوظائف وتكامل البيانات قبل الاعتماد التشغيلي.
- Free قد يوقف النشر/الخدمات عند بلوغ حد الاستهلاك الشهري. راجع لوحة Credits ولا تعتبر الخدمة ضمان توافر تجاري دائم.

ملاحظة: تم تصحيح ترتيب اختيار عنوان الأصل: `APP_ORIGIN` ثم `DEPLOY_PRIME_URL` ثم `URL`، حتى يطابق التحقق من Origin عنوان معاينة النشر بدلاً من عنوان الموقع الأساسي. اضبط `APP_ORIGIN` صراحةً إذا كانت بيئة الاستضافة لا تمرر متغيرات Netlify التلقائية إلى Functions.
