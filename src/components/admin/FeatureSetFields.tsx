'use client';
import {
  FEATURE_IDS, FEATURE_HINT, FEATURE_LABEL, FEATURE_PRESETS, PRESET_DISABLED, PRESET_LABEL, isFeaturePreset,
  type FeatureId, type FeaturePreset,
} from '@/lib/features';

// アカウントごとに使える機能のまとまり（docs/38）。権限（管理者・経理担当・人事担当）とは別で、機能セットは画面を絞るだけ。
// プリセットを選ぶとチェックが一括で変わり、チェックを触ると自動で「カスタム」になる。
export type FeatureChoice = { preset: FeaturePreset; disabled: FeatureId[] };

export function featureChoice(preset: string | null | undefined, disabled: string[] | null | undefined): FeatureChoice {
  const p: FeaturePreset = isFeaturePreset(preset) ? preset : 'all';
  const off: FeatureId[] = p === 'custom'
    ? FEATURE_IDS.filter(f => (disabled ?? []).includes(f))
    : [...PRESET_DISABLED[p]];
  return { preset: p, disabled: off };
}

export default function FeatureSetFields({ value, onChange, idPrefix }: {
  value: FeatureChoice;
  onChange: (next: FeatureChoice) => void;
  idPrefix: string;
}) {
  function choosePreset(raw: string) {
    if (!isFeaturePreset(raw)) return;
    // カスタムに切り替えたときは、いまのチェック状態をそのまま引き継ぐ
    onChange({ preset: raw, disabled: raw === 'custom' ? [...value.disabled] : [...PRESET_DISABLED[raw]] });
  }
  function toggle(f: FeatureId) {
    const off = new Set<FeatureId>(value.disabled);
    if (off.has(f)) off.delete(f); else off.add(f);
    onChange({ preset: 'custom', disabled: FEATURE_IDS.filter(x => off.has(x)) });
  }

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3 sm:col-span-2">
      <label className="label" htmlFor={`${idPrefix}-preset`}>利用できる機能</label>
      <select
        id={`${idPrefix}-preset`}
        className="select max-md:min-h-10"
        value={value.preset}
        onChange={e => choosePreset(e.target.value)}
      >
        {FEATURE_PRESETS.map(p => <option key={p} value={p}>{PRESET_LABEL[p]}</option>)}
      </select>

      <fieldset className="mt-3">
        <legend className="text-xs font-medium text-gray-600">使う機能（チェックを外すと、その画面とAPIを使えなくなります）</legend>
        <div className="mt-1 grid grid-cols-1 gap-0.5 sm:grid-cols-2">
          {FEATURE_IDS.map(f => {
            const id = `${idPrefix}-${f}`;
            return (
              <label key={f} htmlFor={id} className="flex min-h-10 cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 hover:bg-gray-50">
                <input
                  id={id}
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                  checked={!value.disabled.includes(f)}
                  onChange={() => toggle(f)}
                />
                <span className="min-w-0">
                  <span className="block text-sm text-gray-800">{FEATURE_LABEL[f]}</span>
                  <span className="block text-[11px] leading-relaxed text-gray-500">{FEATURE_HINT[f]}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <p className="mt-2 text-xs leading-relaxed text-gray-500">
        メール・連絡帳・通知・プロフィールは、どの設定でも利用できます。管理者は「管理」も利用できます。
      </p>
    </div>
  );
}
