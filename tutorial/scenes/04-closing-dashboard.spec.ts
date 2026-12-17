import { expect, test } from '@playwright/test';
import { Stage } from '../stage';

test('04 closing the day: unload, quarantine, finance, audit, dashboard', async ({ page }) => {
  const s = new Stage(page, '04-closing-dashboard', 'الجزء 4 من 4 · الإدارة: إغلاق اليوم والمالية ولوحة التحكم');
  const f = () => s.app;
  const dlg = () => f().getByRole('dialog');
  const main = () => f().locator('main');
  await s.open();
  await s.title('الجزء 4: إغلاق اليوم', 'تفريغ الشاحنة، المرتجعات في الحجر، تأكيد التحويلات، استلام النقد، المصاريف، الأصول، السجل، ولوحة التحكم', 6000);
  await s.login('22000002', false);

  // --- fleet: session summary + unload
  await s.nav('الأسطول', 'السائق عاد إلى المصنع. نفتح الأسطول.');
  const card = main().locator('li', { hasText: 'Ahmed Salem' });
  await s.point(card, 'على الشاحنة A1 الآن 30 علبة للبيع و15 مرتجعة.');
  await s.click(card.locator('a'), 'نفتح الجولة.');
  await s.point(main().locator('.grid').nth(1), 'النقد لدى السائق 3,700 (منها 500 من البيع النقدي). والمحصل من المحلات 4,200، منها 1,000 قيد التحقق.');
  await s.point(main().locator('section').nth(1), 'ملخص الجولة: محمّل 150، أمانة 100، بيع 20، مباع عند المحل 80، مرتجع 15.');
  await s.click(main().getByRole('button', { name: 'تفريغ' }), '"تفريغ": نعيد ما بقي إلى المصنع.');
  await s.select(dlg().getByLabel('المنتج'), { label: 'حليب 1 لتر' });
  await s.type(dlg().getByLabel('الكمية'), '30', 'العلب السليمة الباقية: 30، تعود إلى المخزن.');
  await s.point(dlg().getByLabel('تفريغ المرتجعات إلى الحجر'), 'والمرتجعات تذهب إلى "الحجر": مكان منفصل حتى نفحصها. لا تُباع قبل ذلك.');
  await s.click(dlg().getByRole('button', { name: 'تأكيد' }), 'تأكيد.');
  await s.wait(1000);
  await s.point(main().locator('.grid').nth(1), 'الشاحنة فارغة الآن.');
  await s.hide();

  // --- quarantine
  await s.nav('المخزون', 'نفحص المرتجعات في المخزون.');
  await s.click(f().getByRole('radio', { name: 'الحجر' }), '"الحجر".');
  const qrow = () => main().locator('table tr', { hasText: 'حليب 1 لتر' }).first();
  await s.point(qrow(), '15 علبة مرتجعة. زران: "إعادة للبيع" إذا كانت سليمة، و"إتلاف" إذا كانت فاسدة.');
  await s.click(qrow().getByRole('button', { name: 'إعادة للبيع' }), 'فحصنا 10 علب ووجدناها سليمة.');
  await s.type(dlg().getByLabel('الكمية'), '10');
  await s.type(dlg().getByLabel(/السبب/), 'سليمة بعد الفحص');
  await s.click(dlg().getByRole('button', { name: 'تأكيد' }), 'تعود إلى المخزن وتُباع من جديد.');
  await s.click(qrow().getByRole('button', { name: 'إتلاف' }), 'والـ 5 الباقية تالفة: "إتلاف".');
  await s.type(dlg().getByLabel(/السبب/), 'علب منتفخة', 'السبب إجباري في الإتلاف.');
  await s.click(dlg().getByRole('button', { name: 'تأكيد' }), 'قيمتها بالتكلفة تُسجل "خسارة مخزون".');
  await s.click(f().getByRole('radio', { name: 'لدى المحلات' }), '"لدى المحلات": البضاعة بالأمانة عند كل محل.');
  await s.point(main().locator('table tr', { hasText: 'Boutique Nour' }).first(), 'Boutique Nour عنده 5 علب.');
  await s.click(f().getByRole('radio', { name: 'الكل' }));

  // --- finance
  await s.nav('المالية', 'المالية.');
  await s.point(main().locator('.grid').first(), 'ثلاثة أزرار: استلام نقد السائق، تسجيل مصروف، وشراء آلة أو معدات.');
  await s.point(f().getByRole('radiogroup', { name: 'المالية' }), 'وأربع صفحات: الحسابات، التحويلات للتحقق، المصاريف، الأصول.');
  await s.point(main().locator('.grid').nth(1), 'تحويلات قيد التحقق 1,000، ديون المحلات، ديون الموردين، ورصيد لصالح المحلات.');
  await s.click(f().getByRole('radio', { name: 'تحويلات للتحقق' }), 'التحويلات التي سجلها السائقون.');
  const prow = main().locator('table tr', { hasText: 'BK-0001' });
  await s.point(prow, 'بنكيلي 1,000 من Boutique Nour، برقم التحويل واسم السائق.');
  await s.click(prow.getByRole('button', { name: 'تأكيد' }), 'بعد التأكد من وصول المبلغ في حساب بنكيلي: "تأكيد". يصبح المبلغ في رصيد بنكيلي.');
  await s.click(main().getByRole('button', { name: 'استلام نقد السائق' }), 'السائق يسلم النقد: "استلام نقد السائق".');
  await s.point(dlg().getByLabel('السائق'), 'السائق ورصيده: 3,700.');
  await s.point(dlg().getByLabel('إلى'), 'إلى صندوق المصنع أ.');
  await s.point(dlg().getByLabel('المبلغ'), 'المبلغ كاملًا. لا يمكن استلام أكثر مما لديه.');
  await s.click(dlg().getByRole('button', { name: 'تأكيد' }));
  await s.click(main().getByRole('button', { name: 'مصروف' }), 'تسجيل مصروف.');
  await s.select(dlg().getByLabel('الفئة'), { label: 'الوقود' }, 'الفئة: وقود.');
  await s.type(dlg().getByLabel('المبلغ'), '500', '500 أوقية…');
  await s.point(dlg().getByLabel('من حساب'), '…من صندوق المصنع أ.');
  await s.type(dlg().getByLabel('المستفيد'), 'Station Total');
  await s.click(dlg().getByRole('button', { name: 'حفظ' }));
  await s.click(main().getByRole('button', { name: 'شراء آلة' }), '"شراء آلة": المعدات تُسجل أصلًا وليست مصروفًا.');
  await s.type(dlg().getByLabel('الاسم'), 'آلة تعبئة صغيرة');
  await s.type(dlg().getByLabel('التكلفة'), '15000', '15,000 أوقية.');
  await s.type(dlg().getByLabel('الرقم التسلسلي'), 'SN-4471');
  await s.click(dlg().getByRole('button', { name: 'حفظ' }));
  await s.click(f().getByRole('radio', { name: 'الحسابات' }), 'الحسابات وأرصدتها.');
  await s.click(main().getByRole('button', { name: /صندوق المصنع أ/ }), 'الضغط على حساب يفتح كشفه.');
  await s.click(dlg().getByRole('radio', { name: 'كل التواريخ' }), 'كل حركة: وارد، صادر، والرصيد بعدها. 24 ساعة افتراضيًا، أو كل التواريخ.');
  await s.say('الرصيد الافتتاحي 100,000، ثم الشراء، ونقد السائق، والمصروف، والآلة. الرصيد الآن 60,200.');
  await s.click(dlg().getByRole('button', { name: 'إغلاق' }));
  await s.click(f().getByRole('radio', { name: 'المصاريف' }), 'قائمة المصاريف…');
  await s.click(f().getByRole('radio', { name: 'الأصول' }), '…وقائمة الأصول.');
  await s.click(f().getByRole('radio', { name: 'الحسابات' }));

  // --- shops from the office
  await s.nav('المحلات', 'المدير يرى كل المحلات.');
  await s.point(main().locator('li', { hasText: 'محل الأمل' }), 'محل الأمل عليه 300 مستحقة.');
  await s.click(main().locator('a', { hasText: 'Boutique Nour' }), 'صفحة المحل…');
  await s.scrollBy(500);
  await s.say('…وآخر العمليات: التسليم، الزيارة، والتحصيل.');
  await s.scrollTop();

  // --- audit
  await s.nav('السجل', 'السجل: كل عملية باسم من قام بها ووقتها وعنوانه. لا يمكن تعديله أو حذفه.');
  await s.point(main().locator('table tr').nth(1), 'هنا مثلًا آخر العمليات. نفس بطاقة البحث والفترة: آخر 24 ساعة افتراضيًا.');

  // --- dashboard
  await s.nav('الرئيسية', 'وأخيرًا لوحة التحكم: صورة كاملة لليوم.');
  await s.point(main().locator('section').first(), 'الفترة: 24 ساعة افتراضيًا. يمكن اختيار 7 أيام، 30 يومًا، أو كل التواريخ.');
  const sec = (title: string) => main().locator('section').filter({ has: f().locator('h2', { hasText: title }) }).first();
  const metric = (label: string) => main().getByText(label, { exact: true }).first().locator('..');
  await s.point(metric('المبيعات'), 'المبيعات 5,000: البيع النقدي 500، الآجل 500، وما باعه Boutique Nour 4,000. الأمانة ليست بيعًا.');
  await s.point(metric('التحصيلات'), 'التحصيلات المؤكدة.');
  await s.point(metric('الربح الإجمالي'), 'الربح الإجمالي = المبيعات − تكلفة المبيعات (100 علبة × 28.57).');
  await s.point(metric('الربح التشغيلي'), 'الربح التشغيلي بعد المصاريف وخسارة الإتلاف، قبل الاستهلاك.');
  await s.point(metric('ذمم المحلات'), 'ما على المحلات من ديون: 300.');
  await s.point(metric('الأرصدة المالية'), 'كل المال: الصناديق والمحافظ والبنك ونقد السائقين.');
  await s.point(metric('ذمم الموردين'), 'ما على المصنع للموردين: 4,000 للسكر.');
  await s.say('كل رقم يمكن الضغط عليه لفتح القائمة التي جاء منها.');
  await s.point(main().locator('svg').first(), 'الرسم: المبيعات والتحصيلات عبر الأيام. المرور على النقطة يعرض الأرقام.');
  await s.point(sec('تنبيهات'), 'التنبيهات: زيارات متأخرة، تحويلات للتحقق، جولات غير مغلقة، دفعات قريبة الانتهاء، مخزون منخفض. كل تنبيه يفتح الصفحة المعنية.');
  await s.scrollBy(600);
  await s.point(sec('المخزون بالتكلفة'), 'المخزون بالتكلفة حسب المكان، وقيمة الأمانة عند المحلات بسعر البيع، والأصول.');
  await s.point(sec('المصانع'), 'وعند وجود أكثر من مصنع: المبيعات والإنتاج لكل مصنع.');
  await s.scrollTop();

  // --- same admin on a phone
  await s.setMode('phone');
  await s.say('نفس الحساب على الهاتف: القائمة الجانبية تصبح شريطًا في الأسفل بأهم 4 صفحات.');
  await s.click(f().locator('nav.fixed button[aria-haspopup="dialog"]'), '"المزيد" يعرض كل الصفحات.');
  await s.say('وكل القوائم تتحول إلى بطاقات تُفتح بالضغط لرؤية التفاصيل.');
  await s.click(dlg().locator('a', { hasText: 'المشتريات' }));
  await s.click(main().locator('[data-records] li').first(), 'نضغط على البطاقة فتظهر التفاصيل.');
  await s.wait(1500);
  await s.title('الدورة كاملة', 'شراء ← إنتاج ← تحميل ← تسليم وبيع ← زيارة وتحصيل ← تفريغ ← المالية ← لوحة التحكم', 6500, 'بسمة');
  await s.close();
});
