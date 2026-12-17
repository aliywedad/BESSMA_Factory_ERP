import { expect, test } from '@playwright/test';
import { Stage } from '../stage';

test('02 purchasing, production, stock, loading a lorry', async ({ page }) => {
  const s = new Stage(page, '02-purchase-production', 'الجزء 2 من 4 · الإدارة: الشراء والإنتاج والمخزون وتحميل الشاحنة');
  const f = () => s.app;
  const dlg = () => f().getByRole('dialog');
  await s.open();
  await s.title('الجزء 2: من المواد الخام إلى الشاحنة', 'نشتري الحليب والعلب، ننتج "حليب 1 لتر"، نراجع المخزون، ثم نحمّل شاحنة السائق', 5500);
  await s.login('22000002', false);
  await s.say('دخلنا بحساب المدير العام. الواجهة بقيت بالعربية لأن اللغة محفوظة للمستخدم.');

  // --- purchase 1: paid in full
  await s.nav('المشتريات', 'المشتريات: كل شراء يُدخل المواد إلى المخزن ويسجل الدفع أو الدين تلقائيًا.');
  await s.click(f().getByRole('button', { name: 'شراء جديد' }), 'زر "شراء جديد".');
  await s.select(dlg().getByLabel('المصنع'), { label: 'المصنع أ' }, 'المصنع الذي تدخل إليه المواد.');
  await s.point(dlg().getByLabel('التاريخ'), 'التاريخ يكون اليوم تلقائيًا. يمكن اختيار يوم سابق، لكن ليس يومًا في المستقبل.');
  await s.select(dlg().getByLabel('المورد'), { label: 'Laiterie du Fleuve' }, 'المورد.');
  await s.type(dlg().getByLabel('المرجع'), 'FAC-0412', 'رقم فاتورة المورد، للبحث لاحقًا.');
  await s.say('الأسطر: لكل مادة سطر فيه المنتج والكمية والوحدة والسعر.');
  await s.select(dlg().getByLabel('المنتج').nth(0), { label: 'حليب' }, 'السطر الأول: حليب خام.');
  await s.type(dlg().getByLabel('الكمية').nth(0), '1000', 'الكمية: 1000 لتر.');
  await s.type(dlg().getByLabel('السعر').nth(0), '25', 'سعر اللتر: 25 أوقية.');
  await s.type(dlg().getByLabel('الدفعة').nth(0), 'L-0412', 'الحليب له صلاحية، فنكتب رقم الدفعة…');
  await dlg().getByLabel('الصلاحية').nth(0).fill('2027-01-10');
  await s.point(dlg().getByLabel('الصلاحية').nth(0), '…وتاريخ انتهائها. النظام يصرف الأقدم انتهاءً أولًا.');
  await s.click(dlg().getByRole('button', { name: 'إضافة سطر' }), '"إضافة سطر" لمادة ثانية.');
  await s.select(dlg().getByLabel('المنتج').nth(1), { label: 'علبة 1 لتر' }, 'علب التغليف.');
  await s.type(dlg().getByLabel('الكمية').nth(1), '1000');
  await s.point(dlg().getByLabel('الوحدة').nth(1), 'يمكن الشراء بالكرتونة بدل القطعة: الكرتونة = 24 علبة، والنظام يحوّل الكمية تلقائيًا.');
  await s.type(dlg().getByLabel('السعر').nth(1), '3', 'سعر العلبة: 3 أوقية.');
  await s.point(dlg().getByLabel('نقل وجمارك'), '"نقل وجمارك": مصاريف إضافية للشحنة. تُوزَّع على الأسطر حسب القيمة أو الكمية وتدخل في تكلفة المواد.');
  await s.point(dlg().getByRole('radiogroup', { name: 'الدفع' }), 'الدفع: مدفوع بالكامل، جزئي، أو غير مدفوع.');
  await s.click(dlg().getByRole('radio', { name: 'جزئي' }), '"جزئي" يطلب المبلغ المدفوع، والباقي يصبح دينًا للمورد.');
  await s.click(dlg().getByRole('radio', { name: 'مدفوع بالكامل' }), 'هنا ندفع كل المبلغ…');
  await s.point(dlg().getByLabel('الحساب'), '…من صندوق المصنع أ. يظهر رصيد كل حساب، ولا يُقبل دفع أكثر من الرصيد.');
  await s.point(dlg().locator('dl'), 'الملخص: قيمة البضاعة، النقل، المجموع، والمتبقي.');
  await s.click(dlg().getByRole('button', { name: /^حفظ/ }), 'حفظ: 28,000 أوقية.');
  const prow = (t: string) => f().locator('table tr', { hasText: t });
  await expect(prow('Laiterie du Fleuve').first()).toBeVisible();
  await s.point(prow('Laiterie du Fleuve').first(), 'الشراء مسجل برقم تلقائي، وحالته "مدفوع بالكامل".');

  // --- purchase 2: unpaid
  await s.click(f().getByRole('button', { name: 'شراء جديد' }), 'شراء ثانٍ، هذه المرة دون دفع.');
  await dlg().getByLabel('المصنع').selectOption({ label: 'المصنع أ' });
  await s.select(dlg().getByLabel('المورد'), { label: 'Emballages Atlantique' });
  await s.select(dlg().getByLabel('المنتج').nth(0), { label: 'سكر' }, 'سكر: 100 كغ بسعر 40.');
  await s.type(dlg().getByLabel('الكمية').nth(0), '100');
  await s.type(dlg().getByLabel('السعر').nth(0), '40');
  await s.click(dlg().getByRole('radio', { name: 'غير مدفوع' }), '"غير مدفوع": المورد مطلوب، والمبلغ كله دين عليه.');
  await s.click(dlg().getByRole('button', { name: /^حفظ/ }));
  await expect(prow('Emballages Atlantique')).toBeVisible();
  await s.point(prow('Emballages Atlantique'), 'الحالة "غير مدفوع" والمتبقي 4,000. يظهر هذا الدين في لوحة التحكم تحت "ذمم الموردين".');
  await s.hide();

  // --- date window
  await s.say('كل قائمة عمليات تعرض آخر 24 ساعة فقط، حتى لا تُحمَّل كل البيانات دون حاجة.');
  await s.point(f().getByRole('group').getByRole('button', { name: '24 ساعة' }), 'نغير الفترة من هنا: 24 ساعة، 7 أيام، 30 يومًا، أو كل التواريخ.');
  await s.click(f().getByRole('group').getByRole('button', { name: '7 أيام' }));
  await s.point(f().getByText('من', { exact: true }).first(), 'أو نحدد بالضبط "من" و"إلى" بالتاريخ والساعة.');
  await s.click(f().getByRole('group').getByRole('button', { name: '24 ساعة' }));

  // --- production
  await s.nav('الإنتاج', 'الإنتاج: نحوّل المواد الخام إلى منتج جاهز.');
  await s.click(f().getByRole('button', { name: 'دفعة إنتاج' }), 'زر "دفعة إنتاج".');
  await dlg().getByLabel('المصنع').selectOption({ label: 'المصنع أ' });
  await s.select(dlg().getByLabel('المنتج').nth(0), { label: 'حليب 1 لتر' }, 'المنتج الذي صنعناه: حليب 1 لتر.');
  await s.type(dlg().getByLabel('المخطط'), '1000', 'المخطط: كنا نريد 1000 علبة.');
  await s.type(dlg().getByLabel('السليم'), '980', 'السليم: خرجت 980 علبة صالحة.');
  await s.type(dlg().getByLabel('التالف'), '20', 'التالف: 20 علبة.');
  await s.point(dlg().getByText(/المردود/), 'النظام يحسب المردود: 98%.');
  await s.say('المواد المستعملة: يظهر تحت كل مادة الكمية المتوفرة في المخزن.');
  await s.select(dlg().getByLabel('المنتج').nth(1), { label: 'حليب' });
  await s.type(dlg().getByLabel('الكمية').nth(0), '1200', 'لو كتبنا كمية أكبر من المتوفر…');
  await s.point(dlg().getByText(/المتوفر/).first(), '…يتحول الرقم إلى الأحمر ولا يمكن الحفظ. لا يُسمح بمخزون سالب أبدًا.');
  await s.type(dlg().getByLabel('الكمية').nth(0), '1000', 'نصحح: 1000 لتر.');
  await s.click(dlg().getByRole('button', { name: 'إضافة سطر' }));
  await s.select(dlg().getByLabel('المنتج').nth(2), { label: 'علبة 1 لتر' }, 'و1000 علبة فارغة.');
  await s.type(dlg().getByLabel('الكمية').nth(1), '1000');
  await s.point(dlg().getByLabel('خسارة غير عادية'), '"خسارة غير عادية": إذا كان التالف بسبب عطل أو حادث نضع علامة ونكتب السبب، فتُسجل الخسارة كمصروف بدل أن تدخل في تكلفة المنتج.');
  await s.say('هنا التالف عادي، فتكلفة كل المواد تُوزع على 980 علبة سليمة.');
  await s.click(dlg().getByRole('button', { name: 'حفظ' }), 'حفظ.');
  const brow = f().locator('table tr', { hasText: 'حليب 1 لتر' }).first();
  await expect(brow).toBeVisible();
  await s.point(brow, 'الدفعة مسجلة: 980 علبة، مردود 98%، وتكلفة الوحدة 28.57 أوقية. لها رقم دفعة يُتتبع حتى المحل.');
  await s.hide();

  // --- stock
  await s.nav('المخزون', 'المخزون: صورة لحظية لكل الكميات وقيمتها بالتكلفة.');
  await s.click(f().getByRole('radio', { name: 'المخزن' }), '"المخزن": المنتجات الجاهزة.');
  await s.point(f().locator('table tr', { hasText: 'حليب 1 لتر' }).first(), '980 علبة، برقم الدفعة وتاريخ الانتهاء والقيمة.');
  await s.click(f().getByRole('radio', { name: 'المواد الخام' }), '"المواد الخام": ما بقي من المواد الخام.');
  await s.say('الأزرار الأخرى: الحجر للبضاعة المرتجعة، الشاحنات، وما لدى المحلات بالأمانة.');
  await s.click(f().getByRole('radio', { name: 'الكل' }));

  // --- fleet: open session and load
  await s.nav('الأسطول', 'الأسطول: لكل شاحنة سائقها وما عليها من بضاعة.');
  const card = f().locator('main li', { hasText: 'Ahmed Salem' });
  await s.point(card, 'الشاحنة A1 للسائق أحمد سالم. لا توجد جولة مفتوحة بعد.');
  await s.click(card.getByRole('button', { name: 'فتح جولة' }), '"فتح جولة": الجولة هي يوم عمل السائق. كل ما يحمله ويبيعه ويحصّله يُسجل فيها.');
  await s.click(card.locator('a'), 'نفتح الجولة.');
  await s.click(f().getByRole('button', { name: 'تحميل' }), '"تحميل": ننقل البضاعة من المخزن إلى الشاحنة.');
  await s.select(dlg().getByLabel('المنتج'), { label: 'حليب 1 لتر' });
  await s.type(dlg().getByLabel('الكمية'), '150', '150 علبة. يظهر المتوفر في المخزن تحت الخانة.');
  await s.click(dlg().getByRole('button', { name: 'تأكيد' }), 'تأكيد.');
  await expect(f().getByText('150').first()).toBeVisible();
  await s.point(f().locator('main section').first(), 'الشاحنة تحمل الآن 150 علبة. السائق يراها مباشرة على هاتفه.');
  await s.say('الأرقام هنا: ما على الشاحنة، المرتجعات، النقد لدى السائق، والمحصل. وسنعود لهذه الصفحة في نهاية اليوم للتفريغ.');
  await s.hide();
  await s.title('نهاية الجزء 2', 'في الجزء 3: السائق على الهاتف — محل جديد، تسليم، بيع، زيارة، وتحصيل', 4000);
  await s.close();
});
