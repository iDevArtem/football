import { useState } from "react";
import { createPortal } from "react-dom";
import { ageGroups } from "../../types/football";
import { ModalSheet } from "../ui/ModalSheet";
import type { Run } from "./shared";

type Reason = "age" | "invites";

export function CallAccess({ reason, run, className }: {
  reason: Reason;
  run: Run;
  className: string;
}) {
  const [open, setOpen] = useState(false);
  const [age, setAge] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const chooseAge = reason === "age";
  async function apply() {
    if (saving || (chooseAge && !age)) return;
    setSaving(true);
    setFailed(false);
    const ok = await run("/me", chooseAge ? { age_group: age } : { invites: true }, "PATCH");
    setSaving(false);
    if (ok) setOpen(false);
    else setFailed(true);
  }
  return (
    <>
      <button type="button" className={className} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {chooseAge ? "Указать возрастную группу" : "Настроить приглашения"}
      </button>
      {createPortal(
        <ModalSheet
          open={open}
          title={chooseAge ? "Возрастная группа" : "Приглашения на игры"}
          onClose={() => { if (!saving) setOpen(false); }}
        >
          <div className="call-access">
            {chooseAge ? (
              <>
                <p>Группа видна только вам. С 18 лет можно создавать городские кличи и получать приглашения вне клуба.</p>
                <label>
                  Моя группа
                  <select name="age" value={age} disabled={saving} onChange={(e) => setAge(e.target.value)}>
                    <option value="">Выберите группу</option>
                    {ageGroups.map((v) => <option key={v} value={v}>{v === "<18" ? "До 18" : v}</option>)}
                  </select>
                </label>
                {age === "<18" && <small>Вы можете искать игру в своих клубах.</small>}
              </>
            ) : (
              <p>Включить приглашения и запросы в друзья для вашей игровой карточки? Видимость в каталоге останется прежней. Запись в игру вы подтвердите отдельно.</p>
            )}
            {failed && <p role="alert">Настройки не сохранены. Проверьте данные и попробуйте ещё раз.</p>}
            <button type="button" className="btn primary" disabled={saving || (chooseAge && !age)} onClick={apply}>
              {saving ? "Сохраняем…" : chooseAge ? "Сохранить группу" : "Разрешить приглашения и запросы"}
            </button>
            <button type="button" className="btn secondary" disabled={saving} onClick={() => setOpen(false)}>
              Оставить как есть
            </button>
          </div>
        </ModalSheet>,
        document.body,
      )}
    </>
  );
}
