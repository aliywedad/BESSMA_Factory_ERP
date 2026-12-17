import { useState } from 'react';
import { Plus, Truck, Store } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Checkbox, Field, Input, Select } from '../components/ui/field';
import { StatusLabel } from '../components/ui/status';
import { Sheet } from '../components/ui/sheet';
import { EmptyState, ErrorState, SkeletonRows } from '../components/ui/states';
import { RecordList } from '../components/RecordList';
import { fmtMoney, fmtNumber } from '../lib/format';

const SWATCHES = [
  ['bg', '#F5F7F8'], ['surface', '#FFFFFF'], ['primary', '#12665E'], ['primary-hover', '#0D514B'], ['ink', '#17252B'],
  ['muted', '#586872'], ['line', '#DCE3E6'], ['success', '#166534'], ['warning', '#92400E'], ['danger', '#B42318'], ['info', '#1D4ED8'],
] as const;

// Development-only fixture (fictional).
const DEMO = [
  { id: '1', shop: 'Shop #0042', qty: '100', value: '5000', due: 'today' as const },
  { id: '2', shop: 'Boutique Nour', qty: '35', value: '1750', due: 'overdue' as const },
  { id: '3', shop: 'محل الأمل', qty: '0', value: '0', due: 'later' as const },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-4">
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function DesignSystemPage() {
  const [sheet, setSheet] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <Section title="Colors">
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {SWATCHES.map(([n, hex]) => (
            <div key={n} className="flex flex-col gap-1 text-xs">
              <div className="h-10 rounded-[var(--radius-input)] border border-line" style={{ background: hex }} />
              <span className="font-medium">{n}</span>
              <span dir="ltr" className="num text-muted">{hex}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Type">
        <p className="num text-[1.75rem] leading-tight font-bold">{fmtMoney('850000')}</p>
        <p className="text-xl font-semibold">العنوان · Titre de section</p>
        <p>النص الأساسي للتطبيق · Texte courant de l'application</p>
        <p className="text-sm text-muted">نص ثانوي · Texte secondaire</p>
        <p className="num">{fmtNumber('1234567.891', 3)} · {fmtNumber('2400')}</p>
      </Section>

      <Section title="Buttons">
        <div className="flex flex-wrap gap-2">
          <Button><Plus className="size-5" aria-hidden />Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Danger</Button>
          <Button loading>Loading</Button>
          <Button disabled>Disabled</Button>
        </div>
      </Section>

      <Section title="Status">
        <div className="flex flex-wrap gap-2">
          <StatusLabel tone="success">مدفوع</StatusLabel>
          <StatusLabel tone="warning">قيد التحقق</StatusLabel>
          <StatusLabel tone="danger">متأخر</StatusLabel>
          <StatusLabel tone="info">مفتوح</StatusLabel>
          <StatusLabel tone="neutral">مسودة</StatusLabel>
        </div>
      </Section>

      <Section title="Fields">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="الكمية">{(id) => <Input id={id} inputMode="decimal" dir="ltr" className="num text-start" defaultValue="80" />}</Field>
          <Field label="الوحدة">{(id) => <Select id={id}><option>pcs</option><option>L</option><option>kg</option></Select>}</Field>
          <Field label="المبلغ" error="مطلوب">{(id, d) => <Input id={id} aria-invalid aria-describedby={d} />}</Field>
          <Checkbox label="البيع بالآجل" defaultChecked />
        </div>
        <Button variant="secondary" className="self-start" onClick={() => setSheet(true)}>Open sheet</Button>
        <Sheet open={sheet} onOpenChange={setSheet} title="تسليم جديد" footer={<Button className="w-full">تأكيد</Button>}>
          <p className="text-muted">Sheet body</p>
        </Sheet>
      </Section>

      <Section title="Record list">
        <RecordList
          items={DEMO}
          rowKey={(r) => r.id}
          status="success"
          title={(r) => <span className="inline-flex items-center gap-2"><Store className="size-4 text-muted" aria-hidden />{r.shop}</span>}
          meta={(r) => `${fmtNumber(r.qty)} · ${fmtMoney(r.value)}`}
          badge={(r) => (r.due === 'overdue' ? <StatusLabel tone="danger">متأخر</StatusLabel> : r.due === 'today' ? <StatusLabel tone="info">اليوم</StatusLabel> : <StatusLabel tone="neutral">لاحقًا</StatusLabel>)}
          details={(r) => [{ label: 'بضاعة لدى المحل', value: fmtNumber(r.qty) }, { label: 'القيمة المحتملة', value: fmtMoney(r.value) }]}
          actions={() => <Button size="sm"><Truck className="size-4" aria-hidden />بدء الزيارة</Button>}
          columns={[
            { key: 's', header: 'Shop', cell: (r) => r.shop },
            { key: 'q', header: 'Qty', cell: (r) => <span className="num">{fmtNumber(r.qty)}</span> },
            { key: 'v', header: 'Value', cell: (r) => <span className="num">{fmtMoney(r.value)}</span> },
          ]}
        />
      </Section>

      <Section title="States">
        <SkeletonRows rows={2} />
        <EmptyState />
        <ErrorState error={new Error('x')} onRetry={() => {}} />
      </Section>
    </div>
  );
}
