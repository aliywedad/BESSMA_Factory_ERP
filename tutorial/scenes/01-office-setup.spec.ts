import { expect, test } from '@playwright/test';
import { Stage } from '../stage';

test('01 office setup: sign-in, menu, users, roles, products', async ({ page }) => {
  const s = new Stage(page, '01-office-setup', 'الجزء 1 من 4 · الإدارة: الدخول والمستخدمون والأدوار والمنتجات');
  const f = () => s.app;
  await s.open();

  await s.title('بسمة — نظام إدارة المصنع', 'شرح كامل للتطبيق: من شراء المواد الخام إلى البيع للمحلات ولوحة التحكم', 6000, 'دليل الاستخدام');
  await s.title('الجزء 1: التجهيز', 'الدخول، تغيير اللغة، القائمة، المستخدمون، الأدوار المخصصة، المنتجات', 5000);

  // --- sign in
  await s.say('نبدأ بحساب المدير العام. المدير العام يملك كل الصلاحيات في كل المصانع.');
  await s.login('22000002');
  await s.say('هذا الحساب يستعمل الفرنسية. زر اللغة في الأعلى يبدّل بين العربية والفرنسية، ويُحفظ الاختيار لكل مستخدم.');
  await s.click(f().getByRole('button', { name: 'Langue' }), 'نضغط على "العربية" فتنقلب الواجهة كلها من اليسار إلى اليمين.');
  await expect(f().locator('html')).toHaveAttribute('dir', 'rtl');
  await s.wait(1200);

  // --- menu tour
  await s.say('على الحاسوب تظهر القائمة على الجانب. على الهاتف تصبح شريطًا في أسفل الشاشة، وسنراه لاحقًا.');
  const tour: [string, string][] = [
    ['الرئيسية', 'الرئيسية: لوحة التحكم، فيها المبيعات والأرباح والأرصدة والتنبيهات.'],
    ['المخزون', 'المخزون: كل الكميات حسب المكان، المواد الخام، المخزن، الشاحنات، المحلات، والحجر.'],
    ['الأسطول', 'الأسطول: الشاحنات والسائقون، فتح الجولة، تحميل الشاحنة وتفريغها.'],
    ['المالية', 'المالية: الصناديق والمحافظ والبنك، تأكيد التحويلات، استلام نقد السائق، المصاريف والأصول.'],
    ['المحلات', 'المحلات: كل المحلات وما لديها من بضاعة ومبالغ مستحقة.'],
    ['المشتريات', 'المشتريات: تسجيل شراء المواد الخام والتغليف من الموردين.'],
    ['الإنتاج', 'الإنتاج: تحويل المواد إلى منتجات جاهزة وحساب تكلفة الوحدة.'],
    ['المنتجات', 'المنتجات: قائمة المواد والمنتجات والوحدات والأسعار.'],
    ['المستخدمون', 'المستخدمون: إضافة الحسابات وتعديلها وإيقافها.'],
    ['الأدوار', 'الأدوار: مجموعات صلاحيات تُمنح للمستخدمين.'],
    ['السجل', 'السجل: كل عملية في النظام مسجلة باسم من قام بها ووقتها.'],
  ];
  for (const [label, caption] of tour) await s.point(f().locator('aside nav a', { hasText: label }), caption);
  await s.hide();
  await s.point(f().locator('header select'), 'هنا نختار المصنع. "كل المصانع" يجمع الأرقام، أو نختار مصنعًا واحدًا لنرى أرقامه فقط.');
  await s.point(f().locator('aside').getByText('Mariem Ahmed'), 'في أسفل القائمة اسم المستخدم ودوره وزر الخروج.');
  await s.hide();

  // --- users
  await s.nav('المستخدمون', 'نفتح صفحة المستخدمين.');
  await s.say('كل قائمة في التطبيق فوقها بطاقة بحث. البحث يتم في الخادم، فيبقى سريعًا مهما كبرت البيانات.');
  const search = f().getByRole('searchbox').first();
  await s.type(search, 'Ahmed', 'نكتب جزءًا من الاسم أو رقم الهاتف…');
  await s.wait(1500);
  await s.say('النتائج تتغير مباشرة أثناء الكتابة.');
  await s.click(f().getByRole('button', { name: 'مسح' }).first(), 'زر × يمسح البحث.');
  await s.point(f().getByRole('button', { name: 'تصفية' }), 'زر "تصفية" يفتح ويغلق خيارات إضافية لتوفير المساحة: الدور، الحالة، الدور المخصص.');
  await s.hide();
  const row = (name: string) => f().locator('table tr', { hasText: name });
  await s.point(row('Moussa Diallo').getByRole('button', { name: 'تعديل' }), '"تعديل" يغيّر الاسم والدور واللغة والمصانع والأدوار المخصصة.');
  await s.point(row('Moussa Diallo').getByRole('button', { name: 'تغيير الرمز' }), '"تغيير الرمز" يضع رمزًا سريًا جديدًا إذا نسيه المستخدم.');
  await s.point(row('Moussa Diallo').getByRole('button', { name: 'إيقاف' }), '"إيقاف" يمنع الحساب من الدخول دون حذف تاريخه.');
  await s.hide();

  await s.click(f().getByRole('button', { name: 'مستخدم جديد' }), 'نضيف سائقًا جديدًا: زر "مستخدم جديد".');
  const dlg = () => f().getByRole('dialog');
  await s.type(dlg().getByLabel('الاسم'), 'Brahim Vall', 'الاسم الكامل.');
  await s.type(dlg().getByLabel('الهاتف'), '33000010', 'رقم الهاتف، وهو اسم الدخول.');
  await s.select(dlg().getByLabel('الدور الأساسي'), 'DRIVER', 'الدور الأساسي ثلاثة أنواع: مدير عام، إداري، أو سائق.');
  await s.select(dlg().getByLabel('اللغة'), 'ar', 'لغة الواجهة لهذا المستخدم.');
  await s.check(dlg().getByLabel('المصنع أ'), 'المصنع الذي يعمل فيه. الإداري يمكن أن يعمل في أكثر من مصنع.');
  await s.check(dlg().getByLabel(/^سائق ·/), 'الأدوار المخصصة تضيف صلاحيات. دور "سائق" يسمح بتسجيل المصاريف. دور "بيع بالآجل" يسمح بالبيع بالدين.');
  await s.type(dlg().getByLabel('الرمز'), '1234', 'رمز سري للسائق، أرقام فقط.');
  await s.click(dlg().getByRole('button', { name: 'حفظ' }), 'ثم "حفظ".');
  await expect(row('Brahim Vall')).toBeVisible();
  await s.point(row('Brahim Vall'), 'المستخدم الجديد يظهر في القائمة وحالته "نشط".');
  await s.click(row('Brahim Vall').getByRole('button', { name: 'إيقاف' }), 'نجرب الإيقاف…');
  await expect(row('Brahim Vall').getByText('موقوف')).toBeVisible();
  await s.point(row('Brahim Vall').getByText('موقوف'), 'صار "موقوف"، ولا يستطيع الدخول.');
  await s.click(row('Brahim Vall').getByRole('button', { name: 'تفعيل' }), 'و"تفعيل" يعيده كما كان.');
  await s.hide();

  // --- roles
  await s.nav('الأدوار', 'الأدوار المخصصة: نحدد بدقة ماذا يستطيع كل مستخدم أن يرى أو يفعل.');
  await s.say('هذه أدوار جاهزة: مدير مصنع، أمين الصندوق، اطلاع فقط، سائق، وسائق يبيع بالآجل. يمكن تعديلها أو إضافة غيرها.');
  await s.click(f().getByRole('button', { name: 'دور جديد' }), 'نضيف دورًا جديدًا: "مراقب المخزون".');
  await s.type(dlg().getByLabel('الاسم بالعربية'), 'مراقب المخزون', 'اسم الدور بالعربية…');
  await s.type(dlg().getByLabel('الاسم بالفرنسية'), 'Contrôleur de stock', '…وبالفرنسية.');
  await s.point(dlg().getByLabel('نوع الحساب'), 'نوع الحساب: دور للإداريين أو دور للسائقين. صلاحيات السائق مختلفة.');
  await s.say('لكل قسم ثلاثة خيارات: "—" لا يراه، "عرض" يرى فقط، "إدارة" يرى ويسجل ويعدل.');
  await s.click(dlg().getByRole('radiogroup', { name: 'المخزون' }).getByRole('radio', { name: 'إدارة' }), 'المخزون: إدارة.');
  await s.click(dlg().getByRole('radiogroup', { name: 'الإنتاج' }).getByRole('radio', { name: 'عرض' }), 'الإنتاج: عرض فقط.');
  await s.click(dlg().getByRole('radiogroup', { name: 'التقارير' }).getByRole('radio', { name: 'عرض' }), 'التقارير: عرض.');
  await s.check(dlg().getByLabel('رؤية التكلفة'), '"رؤية التكلفة" تُظهر قيمة المخزون وتكلفة الوحدة. بدونها تُخفى الأرقام المالية.');
  await s.click(dlg().getByRole('button', { name: 'حفظ' }), 'حفظ.');
  const rrow = (name: string) => f().locator('table tr', { hasText: name });
  await expect(rrow('مراقب المخزون')).toBeVisible();
  await s.click(rrow('مراقب المخزون').getByRole('button', { name: 'المستخدمون' }), 'زر "المستخدمون" يعرض من يملك هذا الدور، ومنه نضيف أو نزيل.');
  await s.type(dlg().getByLabel('إضافة مستخدم'), 'Sidi', 'نبحث عن المستخدم…');
  await s.click(dlg().getByRole('button', { name: 'إضافة مستخدم' }).first(), '…ونضيفه بضغطة.');
  await s.say('صار للمستخدم صلاحيات هذا الدور فورًا، دون أن يخرج ويدخل.');
  await s.click(dlg().getByRole('button', { name: 'إغلاق' }));
  await s.point(rrow('مراقب المخزون').getByRole('button', { name: 'أرشفة' }), '"أرشفة" توقف الدور عن كل من يملكه، ويمكن استعادته لاحقًا.');
  await s.hide();

  // --- products
  await s.nav('المنتجات', 'المنتجات: المواد الخام، التغليف، والمنتجات الجاهزة.');
  await s.click(f().getByRole('radio', { name: 'منتج جاهز' }), 'هذه الأزرار تصفّي حسب النوع.');
  await s.say('لكل منتج وحدة أساسية وسعر بيع. مثلًا "حليب 1 لتر" يباع بـ 50 أوقية، والكرتون يساوي 12 علبة.');
  await s.click(f().getByRole('radio', { name: 'الكل' }));
  await s.click(f().getByRole('button', { name: 'جديد' }), 'نضيف منتجًا جديدًا.');
  await s.select(dlg().getByLabel('النوع'), 'FINISHED', 'النوع: منتج جاهز.');
  await s.type(dlg().getByLabel('الاسم بالعربية'), 'لبن 500 مل');
  await s.type(dlg().getByLabel('الاسم بالفرنسية'), 'Lben 500ml');
  await s.type(dlg().getByLabel('SKU'), 'FG-LBEN-500', 'رمز داخلي اختياري.');
  await s.select(dlg().getByLabel('الوحدة'), { label: 'قطعة' }, 'الوحدة الأساسية: قطعة. الكميات كلها تُحسب بهذه الوحدة.');
  await s.type(dlg().getByLabel('السعر'), '30', 'سعر البيع للمحلات.');
  await s.type(dlg().getByLabel('مخزون منخفض'), '50', 'حد التنبيه: إذا نزل المخزون تحته يظهر تنبيه في لوحة التحكم.');
  await s.check(dlg().getByLabel('الصلاحية', { exact: true }), 'المنتج له تاريخ صلاحية، فيتتبع النظام كل دفعة وتاريخ انتهائها.');
  await s.type(dlg().getByLabel('الصلاحية (أيام)'), '7', 'مدة الصلاحية بالأيام.');
  await s.click(dlg().getByRole('button', { name: 'حفظ' }), 'حفظ.');
  await expect(f().locator('table tr', { hasText: 'لبن 500 مل' })).toBeVisible();
  await s.point(f().locator('table tr', { hasText: 'لبن 500 مل' }), 'المنتج جاهز للاستعمال في الإنتاج والبيع.');
  await s.hide();

  await s.title('نهاية الجزء 1', 'في الجزء 2: شراء المواد، الإنتاج، المخزون، وتحميل الشاحنة', 4000);
  await s.close();
});
