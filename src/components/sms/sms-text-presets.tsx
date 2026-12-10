import styles from "./sms.module.css";

export type SmsTextPreset = { label: string; text: string };

type Props = {
  presets: readonly SmsTextPreset[];
  text: string;
  onSelect: (text: string) => void;
  disabled?: boolean;
};

export default function SmsTextPresets({ presets, text, onSelect, disabled }: Props) {
  return (
    <fieldset className={styles.presets} disabled={disabled}>
      <legend>انتخاب متن آماده</legend>
      {presets.map(preset => (
        <button key={preset.label} type="button" aria-pressed={text === preset.text}
          onClick={() => onSelect(preset.text)}>
          {preset.label}
        </button>
      ))}
    </fieldset>
  );
}
