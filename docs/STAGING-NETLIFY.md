# اختبار HASSOUN ERP على Netlify Deploy Preview

## الهدف

اختبار API وتأسيس مدير تجريبي ومزامنة البيانات على قاعدة Neon مستقلة باسم `hassoun-erp-staging`، من غير استخدام قاعدة Production أو تشغيل migrations على Preview.

## متغيرات Netlify المطلوبة

من Netlify افتح Site configuration → Environment variables، وأضف القيم التالية مع تحديد **Deploy Previews فقط** في Deploy contexts:

1. `DATABASE_URL`: يجب أن يكون له متغير منفصل لكل سياق. عدّل المتغير الحالي الذي كان مضبوطاً على All scopes ليكون **Production فقط**، ثم أضف متغيراً آخر بالاسم نفسه `DATABASE_URL` وقيمته رابط مشروع Neon التجريبي `hassoun-erp-staging` مع اختيار **Deploy Previews فقط**. انسخ رابط Staging من Neon Console ولا ترسله في GitHub أو المحادثة. لا تترك رابط Production متاحاً للـ Deploy Previews.
2. `HS_ENABLE_PREVIEW_API`: القيمة النصية `true`. هذا يسمح بتشغيل API في Deploy Preview فقط؛ Branch Deploy يظل محظوراً.
3. `HS_BOOTSTRAP_TOKEN`: رمز عشوائي مؤقت قوي لا يقل عن 32 حرفاً، ويستخدم لإنشاء مدير اختبار على قاعدة Staging فقط.

اجعل `HS_ENABLE_PREVIEW_API` و`HS_BOOTSTRAP_TOKEN` في Deploy Previews فقط. لا تضف رابط Staging إلى Production scope، ولا تترك رابط Production متاحاً في Deploy Preview. لا تخلط بين القاعدتين ولا تستخدم بيانات الشركة الحقيقية في بيئة الاختبار.

## بعد ضبط المتغيرات

1. أعد نشر أحدث Deploy Preview للفرع `feat/central-erp-11.4.0-resolved`.
2. افتح عنوان Deploy Preview نفسه، وتأكد أن `/api/healthz` يرجع `ok: true`.
3. افتح `/api/v1/setup/status` وتأكد أن قاعدة Staging جديدة ولا يوجد مدير.
4. افتح `/setup.html` وأنشئ مدير اختبار بكلمة مرور قوية غير مستخدمة في Production.
5. احذف `HS_BOOTSTRAP_TOKEN` من Deploy Preview scope ثم أعد نشر المعاينة.
6. اختبر الدخول والخروج وإدارة مستخدم اختبار بصلاحيات محدودة، ثم اختبر إنشاء وتعديل وحذف سجل تجريبي ومزامنته بين متصفحين/جهازين.
7. اختبر backup/restore على قاعدة Staging فقط، وتأكد أن الموظف لا يستطيع الوصول إلى الوحدات خارج صلاحياته.

## الحماية

- Deploy Preview لا يشغّل `server:migrate`؛ قاعدة Staging جهزت مسبقاً بترحيلات قاعدة البيانات الـ11.
- Production يظل على إعداداته الحالية ولا يتأثر بمتغيرات Deploy Preview.
- Branch Deploy يظل يعيد `503 preview_api_disabled`.
- لا تضع أي connection string أو رمز تهيئة أو كلمة مرور في المستودع أو Issues أو Pull Requests.
- بعد انتهاء الاختبار احذف `HS_ENABLE_PREVIEW_API` من Deploy Preview scope لإغلاق API في المعاينات مجدداً.
