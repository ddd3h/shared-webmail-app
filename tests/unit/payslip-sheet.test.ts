import { describe, it, expect } from 'vitest';
import { payMonthLabel, payslipPdfTitle, payslipSheet, type PayslipPdfData } from '@/lib/payslip-sheet';

const e = (label: string, amount: number) => ({ kind: 'earning', label, amount });
const d = (label: string, amount: number) => ({ kind: 'deduction', label, amount });
const base: PayslipPdfData = {
  id: 's', pay_month: '2026-11', title: '給与', pay_date: '2026-12-25', note: null, company: '株式会社サンプル', units: ['営業部', '東京支店'],
  user: { name: '佐藤 花子', worker_type: 'regular' },
  attendance: { from: '2026-10-16', to: '2026-11-15', days: 19, workedMinutes: 9345, overtimeMinutes: 65 },
  items: [e('給与', 300000), e('通勤手当', 12000), d('健康保険料', 15840), d('子ども・子育て支援金', 368), d('厚生年金保険料', 29280), d('所得税（甲欄）', 6750), d('住民税', 14200)],
  claims: [],
};

describe('明細書に書くこと', () => {
  it('勤怠・支給・控除の順に並び、合計の最後が差引支給額', () => {
    const s = payslipSheet(base);
    expect(s).toMatchObject({ heading: '給与明細書', period: '2026年（令和8年）11月分', person: '佐藤 花子 様', units: '営業部・東京支店', company: '株式会社サンプル', payDate: { label: '支給日', value: '2026年12月25日' } });
    expect(s.blocks.map(b => b.name)).toEqual(['勤怠', '支給', '控除']);
    expect(s.blocks[0].cells).toEqual([
      { label: '対象期間', value: '10/16〜11/15' }, { label: '出勤日数', value: '19日' }, { label: '労働時間', value: '155:45' }, { label: '残業時間', value: '1:05' },
    ]);
    expect(s.blocks[1].cells).toEqual([{ label: '給与', value: '300,000' }, { label: '通勤手当', value: '12,000' }]);
    expect(s.totals).toEqual([
      { label: '支給合計', value: '312,000' }, { label: '控除合計', value: '66,438' }, { label: '（うち社会保険料）', value: '45,488' }, { label: '差引支給額', value: '245,562 円' },
    ]);
  });

  it('勤怠がなければ、その枠を出さない。社会保険料が1行なら、うち書きは出さない', () => {
    const s = payslipSheet({ ...base, attendance: null, items: [e('給与', 100), d('社会保険料', 10), d('組合費', 5)] });
    expect(s.blocks.map(b => b.name)).toEqual(['支給', '控除']);
    expect(s.totals.map(t => t.label)).toEqual(['支給合計', '控除合計', '差引支給額']);
  });

  it('業務委託・準業務委託・派遣は「支給」と書かない。役員は給与と同じ', () => {
    for (const worker_type of ['contractor', 'quasi_contractor', 'dispatch'] as const) {
      const s = payslipSheet({ ...base, title: '業務委託報酬', user: { name: '鈴木', worker_type }, attendance: null });
      expect([s.heading, s.payDate.label, s.blocks[0].name, s.totals[0].label, s.totals.at(-1)!.label]).toEqual(['業務委託報酬明細書', '支払日', '報酬', '報酬合計', '差引支払額']);
      expect(JSON.stringify(s)).not.toContain('支給');
    }
    expect(payslipSheet({ ...base, user: { name: '高橋', worker_type: 'executive' } }).totals.at(-1)!.label).toBe('差引支給額');
  });

  it('控除が支給より多ければ、マイナスで書く。支払日がなければ未定', () => {
    const s = payslipSheet({ ...base, pay_date: null, items: [e('給与', 1000), d('住民税', 3500)] });
    expect(s.totals.at(-1)!.value).toBe('−2,500 円');
    expect(s.payDate.value).toBe('未定');
  });

  it('備考と、自動計算の根拠を分ける。経理あての警告（⚠）は載せない', () => {
    const s = payslipSheet({ ...base, note: '⚠ 書類は10日まで\n\n【自動計算】\n・標準報酬月額 320,000円\n⚠ 生年月日が未登録です\n・住民税 14,200円' });
    expect(s.note).toBe('⚠ 書類は10日まで'); // written by a person: kept as it is
    expect(s.basis).toBe('・標準報酬月額 320,000円\n・住民税 14,200円');
  });

  it('見出しと、ファイル名に使う名前', () => {
    expect(['給与', '報酬', '賞与', '給与明細'].map(payslipPdfTitle)).toEqual(['給与明細', '報酬明細', '賞与明細', '給与明細']);
    expect(['賞与', '給与明細', '給与明細書', '給与明細（訂正）'].map(title => payslipSheet({ ...base, title }).heading)).toEqual(['賞与明細書', '給与明細書', '給与明細書', '給与明細（訂正）']);
  });

  it('元号は令和だけ付ける', () => {
    expect(['2019-04', '2019-05', '2020-01', '2027-10'].map(payMonthLabel)).toEqual(['2019年4月分', '2019年（令和元年）5月分', '2020年（令和2年）1月分', '2027年（令和9年）10月分']);
  });
});
