import { useI18n } from "../i18n/i18n";

/**
 * The question before a removal that cannot be undone, asked in the row it belongs to instead of in the
 * browser's own dialog. Focus starts on "Cancel", so Enter does not remove anything by accident.
 */
export function Ask({
  text,
  yes,
  onYes,
  onNo,
}: {
  text: string;
  yes: string;
  onYes: () => void;
  onNo: () => void;
}) {
  const { t } = useI18n();
  return (
    <div
      role="alertdialog"
      aria-label={text}
      className="mt-1 flex w-full basis-full flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onNo();
      }}
    >
      <span className="min-w-0 flex-1">{text}</span>
      <button type="button" autoFocus className="btn" onClick={onNo}>
        {t("common.cancel")}
      </button>
      <button type="button" className="btn btn-danger" onClick={onYes}>
        {yes}
      </button>
    </div>
  );
}
