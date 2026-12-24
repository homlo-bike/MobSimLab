import { useI18n } from "../../i18n/i18n";
import { HintButton } from "../../shell/HintButton";
import { CheckIcon, CloseIcon, TrashIcon } from "../../shell/icons";
import { ObjectComments } from "../comments/Comments";

interface Props {
  /** The open line's name, for the question before deleting it. */
  name: string;
  /** The open line's id, for its comments; absent while it has none. */
  id?: string;
  /** Whether the line was new when it opened: Cancel then discards it, and there is nothing to delete yet. */
  isNew: boolean;
  /** Done: keep the line and go back to the list of lines. */
  onDone: () => void;
  /** Cancel (Discard for a new line): undo what was changed since it opened and go back to the list. */
  onCancel: () => void;
  /** Delete the line, once the planner confirmed. */
  onDelete: () => void;
}

/**
 * Purpose: the top of the street line panel while a line is open: Done keeps it, Cancel puts it back as it opened
 * (Discard removes a new line), and Delete removes a saved line after asking; each goes back to the list of lines.
 * The line's comments show under them.
 */
export function LineList({ name, id, isNew, onDone, onCancel, onDelete }: Props) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="btn btn-pri inline-flex min-h-10 items-center gap-1.5"
          onClick={onDone}
        >
          <CheckIcon size={18} />
          {t("street.done")}
        </button>
        <button type="button" className="btn inline-flex min-h-10 items-center gap-1.5" onClick={onCancel}>
          <CloseIcon size={18} />
          {isNew ? t("street.discardNew") : t("street.cancel")}
        </button>
        {!isNew && (
          <span className="ms-auto">
            <HintButton
              label={t("street.deleteLine")}
              icon={<TrashIcon size={18} />}
              className="icon-btn text-red-700"
              onClick={() => {
                if (window.confirm(t("street.deleteConfirm", { name: name || t("street.untitled") })))
                  onDelete();
              }}
            />
          </span>
        )}
      </div>
      {id && <ObjectComments type="street-line" id={id} />}
    </div>
  );
}
