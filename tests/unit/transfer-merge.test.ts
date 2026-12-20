import { describe, it, expect } from 'vitest';
import { groupTransfers, summarizeTransfers, accountKey, type MergeLine } from '@/lib/transfer-merge';

const SATO = { bankCode: '0001', bankName: 'みずほ銀行', branchCode: '234', branchName: '新宿支店', accountType: 'ordinary' as const, accountNumber: '1234567', holder: 'サトウ タロウ' };
const line = (o: Partial<MergeLine> = {}): MergeLine => ({ ...SATO, who: '佐藤', what: '2026-10 給与', amount: 300000, ...o });

describe('groupTransfers: 同じ口座への振込を1つにまとめる', () => {
  it('合算すると、同じ口座の行が1つになり、金額は足し算。内訳は元の行のまま', () => {
    const lines = [line(), line({ what: '経費の立替金（2件）', amount: 12000 }), line({ who: '鈴木', holder: 'スズキ ハナコ', accountNumber: '7654321', amount: 250000 })];
    const groups = groupTransfers(lines, true);
    expect(groups).toHaveLength(2);
    expect(groups[0].row.amount).toBe(312000);
    expect(groups[0].row.holder).toBe('サトウ タロウ');
    expect(groups[0].lines.map(l => l.what)).toEqual(['2026-10 給与', '経費の立替金（2件）']);
    expect(groups[1].row.amount).toBe(250000);
  });

  it('合算しないときは、1行ずつのまま', () => {
    const groups = groupTransfers([line(), line({ amount: 12000 })], false);
    expect(groups.map(g => g.row.amount)).toEqual([300000, 12000]);
  });

  it('口座番号の先頭のゼロ、名義の全角・半角やひらがなの違いは、同じ口座として扱う', () => {
    const groups = groupTransfers([line({ accountNumber: '0123456' }), line({ accountNumber: '123456', holder: 'ｻﾄｳ ﾀﾛｳ', amount: 1 }), line({ accountNumber: '123456', holder: 'さとう たろう', amount: 2 })], true);
    expect(groups).toHaveLength(1);
    expect(groups[0].row.amount).toBe(300003);
  });

  it('銀行・支店・預金種目・口座番号・名義のどれかが違えば、別の振込のまま', () => {
    const lines = [
      line(),
      line({ bankCode: '0005' }),
      line({ branchCode: '235' }),
      line({ accountType: 'checking' }),
      line({ accountNumber: '1234568' }),
      line({ holder: 'サトウ ジロウ' }),
    ];
    expect(groupTransfers(lines, true)).toHaveLength(6);
  });

  it('alone の行（取引先が手数料を負担する振込申請）は、同じ口座でも合算しない', () => {
    const groups = groupTransfers([line({ amount: 1 }), line({ amount: 2, alone: true }), line({ amount: 3 })], true);
    expect(groups.map(g => g.row.amount)).toEqual([4, 2]);
  });

  it('順番は、最初に出てきた順', () => {
    const b = line({ who: '鈴木', accountNumber: '7654321', amount: 5 });
    const groups = groupTransfers([b, line(), line({ who: '鈴木', accountNumber: '7654321', amount: 6 })], true);
    expect(groups.map(g => g.row.amount)).toEqual([11, 300000]);
  });

  it('accountKey は口座番号を7桁にそろえ、名義を全銀の文字にしてから比べる', () => {
    expect(accountKey(line({ accountNumber: '123456', holder: 'ｻﾄｳ ﾀﾛｳ' }))).toBe(accountKey(line({ accountNumber: '0123456', holder: 'サトウ タロウ' })));
  });
});

describe('summarizeTransfers: 振込ごとの内訳（作成画面と作成履歴で見せるもの）', () => {
  it('人の名前・銀行と支店・口座番号の下4桁・振込額・内訳を返す。口座番号そのものは入れない', () => {
    const [s] = summarizeTransfers(groupTransfers([line(), line({ what: '経費の立替金（2件）', amount: 12000 })], true));
    expect(s).toEqual({
      who: '佐藤', bank: 'みずほ銀行 新宿支店', last4: '4567', amount: 312000,
      items: [{ what: '2026-10 給与', amount: 300000 }, { what: '経費の立替金（2件）', amount: 12000 }],
    });
    expect(JSON.stringify(s)).not.toContain('1234567');
  });

  it('同じ口座に別の名前（社員と取引先など）が入っていたら、両方の名前を出す', () => {
    const [s] = summarizeTransfers(groupTransfers([line(), line({ who: 'サトウ商店', what: '「10月分の請求」', amount: 50000 })], true));
    expect(s.who).toBe('佐藤／サトウ商店');
  });
});
