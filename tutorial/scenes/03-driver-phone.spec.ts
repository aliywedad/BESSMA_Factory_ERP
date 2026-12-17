import { expect, test } from '@playwright/test';
import { Stage } from '../stage';

test('03 driver on the phone: shops, deliveries, visit, collection', async ({ page }) => {
  const s = new Stage(page, '03-driver-phone', 'الجزء 3 من 4 · السائق على الهاتف', 'phone');
  const f = () => s.app;
  const dlg = () => f().getByRole('dialog');
  const main = () => f().locator('main');
  await s.open();
  await s.title('الجزء 3: السائق على الهاتف', 'محل جديد، بيع نقدي، تسليم بالأمانة، بيع بالآجل، زيارة المحل، والتحصيل', 5500);
  await s.say('السائق يستعمل التطبيق على هاتفه. الخط كبير والأزرار كبيرة، وكل شيء بالعربية.');
  await s.login('33000001', false);

  // --- home
  await s.say('الصفحة الرئيسية للسائق أحمد سالم: الشاحنة A1 والجولة المفتوحة اليوم.');
  await s.point(main().getByRole('link', { name: /على الشاحنة/ }), 'عدد العلب على الشاحنة: 150، حمّلها المدير في الجزء 2.');
  await s.point(main().getByText('النقد لديك').locator('..'), 'النقد الذي يحمله السائق. يزيد مع كل تحصيل نقدي.');
  await s.point(main().getByRole('link', { name: /زيارات اليوم/ }), 'الزيارات المطلوبة اليوم…');
  await s.point(main().getByRole('link', { name: /متأخرة/ }), '…والزيارات المتأخرة باللون الأحمر.');
  await s.point(main().locator('ul').first(), 'أربعة اختصارات: تسليم المنتجات، تحصيل مبلغ، مخزوني، المحلات.');
  await s.point(f().locator('nav.fixed'), 'في الأسفل شريط التنقل: الرئيسية، المحلات، الزيارات، المخزون، والمزيد.');
  await s.click(f().locator('nav.fixed button[aria-haspopup="dialog"]'), '"المزيد" يفتح لوحة من الأسفل…');
  await s.point(dlg(), '…فيها كل الصفحات، وتغيير اللغة، وزر الخروج.');
  await s.click(dlg().getByRole('button', { name: 'إغلاق' }));

  // --- my stock
  await s.nav('المخزون', '"المخزون": ما على الشاحنة بالتفصيل.');
  await s.point(main().locator('section').first(), 'كل دفعة برقمها وتاريخ انتهائها. السائق لا يرى التكلفة، فقط الكميات وسعر البيع.');
  await s.nav('الرئيسية');

  // --- shops + new shop
  await s.nav('المحلات', '"المحلات": المحلات التي يزورها السائق.');
  await s.point(f().getByRole('radiogroup'), 'التصفية: الكل، المستحقة، المتأخرة، اليوم، لاحقًا.');
  await s.point(main().locator('a[href^="tel:"]').first(), 'زر الهاتف يتصل بالمحل مباشرة.');
  await s.click(main().getByRole('button', { name: 'محل جديد' }), 'محل جديد؟ نضيفه في ثوانٍ.');
  await s.say('كل الخانات اختيارية. حتى بدون اسم يحصل المحل على رقم داخلي مثل #0006.');
  await s.type(dlg().getByLabel('اسم المحل'), 'Boutique Salam');
  await s.type(dlg().getByLabel('الهاتف'), '36000010');
  await s.type(dlg().getByLabel('المالك'), 'Ely Cheikh');
  await s.type(dlg().getByLabel('العنوان'), 'Tevragh Zeina');
  await s.click(dlg().getByRole('button', { name: 'حفظ' }), 'حفظ.');
  await expect(main().getByRole('status')).toBeVisible();
  await s.point(main().getByRole('status'), 'تم إنشاء المحل. إذا كان الاسم أو الهاتف يشبه محلًا موجودًا، يظهر تنبيه "قد يكون مكررًا".');
  await s.point(main().locator('.grid').first(), 'صفحة المحل: البضاعة الموجودة عنده بالأمانة، والمبالغ المستحقة عليه.');

  // --- direct cash sale
  await s.click(main().getByRole('link', { name: 'تسليم', exact: true }), '"تسليم": نبيع لهذا المحل.');
  await s.point(f().getByRole('radiogroup', { name: 'نوع التسليم' }), 'ثلاثة أنواع: أمانة (يدفع لاحقًا ما يبيعه)، بيع بالآجل (دين)، بيع نقدي (يدفع الآن).');
  await s.click(f().getByRole('radio', { name: 'بيع نقدي' }), 'بيع نقدي.');
  const plus = main().getByRole('button', { name: /حليب 1 لتر \+1/ });
  await s.click(plus, 'الأزرار + و − تغير الكمية بسهولة…');
  await s.click(plus);
  await s.type(main().getByLabel('حليب 1 لتر', { exact: true }), '10', '…أو نكتب الرقم مباشرة: 10 علب.');
  await s.point(main().getByText(/المتوفر 150/), 'المتوفر على الشاحنة يظهر بجانب المنتج.');
  await s.type(main().getByLabel('المبلغ'), '500', 'الدفع نقدًا: 500 أوقية.');
  await s.click(f().getByRole('button', { name: 'مراجعة' }), '"مراجعة": صفحة تأكيد قبل التسجيل.');
  await s.point(main().locator('ul').first(), 'نراجع الكميات والسعر والمجموع والدفع.');
  await s.click(f().getByRole('button', { name: 'تأكيد' }), '"تأكيد" يسجل البيع.');
  await expect(main().getByRole('status')).toContainText('تم التسليم');
  await s.point(main().getByRole('status').locator('..'), 'الوصل: رقم العملية والمبلغ. حتى لو انقطع الاتصال وأعاد السائق الضغط، لا تتكرر العملية.');

  // --- consignment
  await s.click(main().getByRole('button', { name: 'تسليم المنتجات' }), 'تسليم جديد لمحل آخر.');
  await s.type(main().getByRole('searchbox'), 'Nour', 'نبحث عن المحل…');
  await s.click(main().getByRole('button', { name: /Boutique Nour/ }), 'Boutique Nour.');
  await s.point(f().getByRole('radio', { name: 'أمانة' }), '"أمانة" هو الاختيار الأول: البضاعة تبقى ملكًا للمصنع حتى يبيعها المحل.');
  await s.type(main().getByLabel('حليب 1 لتر', { exact: true }), '100', '100 علبة.');
  await s.point(main().getByLabel('الزيارة القادمة'), 'موعد الزيارة القادمة لتحصيل ثمن ما بيع. يظهر في قائمة زيارات السائق.');
  await s.click(f().getByRole('button', { name: 'مراجعة' }));
  await s.say('القيمة 5,000 أوقية، لكنها ليست بيعًا بعد. البيع يُسجل فقط عندما يبيع المحل.');
  await s.click(f().getByRole('button', { name: 'تأكيد' }));
  await expect(main().getByRole('status')).toContainText('تم التسليم');

  // --- credit sale
  await s.click(main().getByRole('button', { name: 'تسليم المنتجات' }), 'وأخيرًا بيع بالآجل.');
  await s.type(main().getByRole('searchbox'), 'الأمل');
  await s.click(main().getByRole('button', { name: /محل الأمل/ }));
  await s.click(f().getByRole('radio', { name: 'بيع بالآجل' }), '"بيع بالآجل" يظهر فقط للسائق الذي يملك هذه الصلاحية.');
  await s.type(main().getByLabel('حليب 1 لتر', { exact: true }), '10', '10 علب، 500 أوقية دينًا على المحل.');
  await s.click(f().getByRole('button', { name: 'مراجعة' }));
  await s.click(f().getByRole('button', { name: 'تأكيد' }));
  await expect(main().getByRole('status')).toContainText('تم التسليم');
  await s.wait(1200);

  // --- visit at Boutique Nour
  await s.nav('المحلات', 'بعد أيام يعود السائق إلى Boutique Nour.');
  await s.type(main().getByRole('searchbox'), 'Nour');
  await s.click(main().locator('a', { hasText: 'Boutique Nour' }));
  await s.point(main().locator('.grid').first(), 'المحل عنده 100 علبة بالأمانة، قيمتها 5,000.');
  await s.click(main().getByRole('link', { name: 'بدء الزيارة' }), '"بدء الزيارة".');
  await s.say('نعدّ مع صاحب المحل: كم باع، كم يُرجع، وكم تالف. الباقي يبقى عنده.');
  await s.type(main().getByLabel('حليب 1 لتر مباع'), '90', 'مباع: 90…');
  await s.type(main().getByLabel('حليب 1 لتر مرتجع'), '15', 'مرتجع: 15…');
  await s.point(main().getByText('أكثر من الموجود'), 'المجموع أكثر مما عنده! يظهر الخطأ ولا يمكن المتابعة.');
  await s.type(main().getByLabel('حليب 1 لتر مباع'), '80', 'نصحح: باع 80.');
  await s.point(main().getByText('يبقى: 5'), 'يبقى عنده 5 علب. قيمة المبيع 4,000.');
  await s.type(main().getByLabel('المبلغ').first(), '3000', 'دفع 3,000 نقدًا…');
  await s.click(main().getByRole('button', { name: 'طريقة أخرى' }), '…والباقي بتحويل: "طريقة أخرى".');
  await s.select(main().getByLabel('الطريقة').nth(1), { label: 'بنكيلي' }, 'بنكيلي.');
  await s.type(main().getByLabel('المبلغ').nth(1), '1000');
  await s.type(main().getByLabel(/المرجع/), 'BK-0001', 'رقم التحويل.');
  await s.point(main().getByText('التحويلات تبقى قيد التحقق'), 'التحويلات تبقى "قيد التحقق" حتى يتأكد المحاسب من وصولها.');
  await s.click(f().getByRole('button', { name: 'مراجعة' }));
  await s.point(main().locator('dl'), 'الملخص: المبيعات الجديدة، المستحق قبل التحصيل، كل طريقة دفع، والمستحق بعد التحصيل: صفر.');
  await s.click(f().getByRole('button', { name: 'تأكيد' }), 'تأكيد.');
  await expect(main().getByRole('status')).toContainText('تم تسجيل الزيارة');
  await s.point(main().locator('dl').first(), 'الوصل: 4,000 محصلة، منها 1,000 قيد التحقق، ولا شيء مستحق.');

  // --- collection only
  await s.nav('المحلات', 'محل الأمل اشترى بالآجل. اليوم يدفع جزءًا.');
  await s.type(main().getByRole('searchbox'), 'الأمل');
  await s.click(main().locator('a', { hasText: 'محل الأمل' }));
  await s.click(main().getByRole('link', { name: 'تحصيل', exact: true }), 'لا توجد عنده أمانة، فيظهر زر "تحصيل".');
  await s.type(main().getByLabel('المبلغ').first(), '200', 'دفع 200 نقدًا.');
  await s.point(f().getByText('المستحق بعد التحصيل').locator('..'), 'يبقى عليه 300.');
  await s.click(f().getByRole('button', { name: 'مراجعة' }));
  await s.click(f().getByRole('button', { name: 'تأكيد' }));
  await expect(main().getByRole('status')).toContainText('تم تسجيل الزيارة');

  // --- back home
  await s.nav('الرئيسية', 'نعود إلى الرئيسية.');
  await s.point(main().getByRole('link', { name: /على الشاحنة/ }), 'بقي على الشاحنة 30 علبة، و15 علبة مرتجعة.');
  await s.point(main().getByText('النقد لديك').locator('..'), 'لدى السائق 3,700 نقدًا يسلمها للمصنع، و1,000 بنكيلي قيد التحقق.');
  await s.say('ملاحظة: إذا أُغلق التطبيق أثناء الكتابة، يحفظ الهاتف المسودة ويعيدها.');
  await s.click(f().locator('nav.fixed button[aria-haspopup="dialog"]'));
  await s.click(dlg().getByRole('button', { name: 'خروج' }), 'وفي نهاية اليوم: "خروج".');
  await s.title('نهاية الجزء 3', 'في الجزء 4: المدير يغلق اليوم — تفريغ الشاحنة، الحجر، المالية، السجل، ولوحة التحكم', 4000);
  await s.close();
});
