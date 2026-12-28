import { Presence } from "../ui/Presence";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { useState } from "react";
import { Check, CreditCard, ExternalLink, LockKeyhole, Pencil, Search, Trash2 } from "lucide-react";
import { apiRequest } from "../../api/client";
import { useProfileDefault } from "../../hooks/useProfileDefault";
import { useTelegram } from "../../hooks/useTelegram";
import type { ClubLocation, FieldLimits, User } from "../../types/domain";
import { formatAuthError } from "../../utils/authErrors";
import { getLocationLabel } from "../../utils/createGame";
import { cardNumberError } from "../../utils/payment";
import { openMapsLocation } from "../../utils/pwa";
import { FieldPicker } from "../create-game/FieldPicker";
import { TacticalPitchSvg } from "../TacticalPitchSvg";
import { ModalSheet } from "../ui/ModalSheet";
import { useToast } from "../ui/ToastContext";
import { fieldCoordinates, formatCardInput, maskedCard } from "./settings";

type Details = User["default_payment_details"];
type Edit = "edit" | "clear" | "catalog";

export function OrganizerSettings({
  payment,
  city,
  limits,
}: {
  payment: boolean;
  city: string;
  limits: FieldLimits;
}) {
  const card = useProfileDefault("default_payment_details", payment);
  const home = useProfileDefault("default_location", !payment);
  const current = payment ? card : home;
  const { toast } = useToast();
  const { hapticNotification } = useTelegram();
  const [modal, setModal] = useState<Edit>();
  const [candidate, setCandidate] = useState<ClubLocation>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const savedCard = card.value;
  const field = home.value;
  const exists = payment ? !!(savedCard?.card_number || savedCard?.recipient) : !!field;
  const coords = fieldCoordinates(String(field?.latitude ?? ""), String(field?.longitude ?? ""));
  const title = payment ? "Реквизиты" : "Домашняя площадка";

  function resetEditor() {
    setModal(undefined);
    setCandidate(undefined);
    setError("");
  }
  function close() {
    if (!busy) resetEditor();
  }
  async function save(
    change: { default_payment_details: Details } | { default_location: ClubLocation | null },
  ) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const updated = await apiRequest<User>("/users/me/profile", {
        method: "PATCH",
        body: JSON.stringify(change),
      });
      current.saved(updated);
      resetEditor();
      hapticNotification("success");
      toast(
        payment
          ? modal === "clear"
            ? "Реквизиты удалены"
            : "Реквизиты сохранены"
          : modal === "clear"
            ? "Домашняя площадка удалена"
            : "Домашняя площадка сохранена",
      );
    } catch (err) {
      hapticNotification("error");
      setError(formatAuthError(err, "Не удалось сохранить изменения. Попробуйте ещё раз."));
    } finally {
      setBusy(false);
    }
  }
  if (current.loading) return <LoadingState>Загружаем настройки…</LoadingState>;
  if (current.failed)
    return (
      <ErrorState retry={current.retry}>Не удалось загрузить настройки.</ErrorState>
    );
  return (
    <>
      <h2>{title}</h2>
      {payment ? (
        <>
          <div className="ac-card">
            <div>
              <CreditCard size={24} /> Сбор оплаты
            </div>
            {exists ? (
              <>
                <b>{maskedCard(savedCard.card_number || "")}</b>
                <span>{savedCard.recipient}</span>
              </>
            ) : (
              <b>Карта не добавлена</b>
            )}
          </div>
          <p className="ac-info">
            <LockKeyhole size={19} />{" "}
            <span>Эти данные подставляются при сборе оплаты за игру. В карточке футболиста они скрыты.</span>
          </p>
        </>
      ) : (
        <>
          <div className="pf-positions ac-pitch">
            <TacticalPitchSvg stadium />
            <div>
              <strong>
                {getLocationLabel(field) || (exists ? "Поле по координатам" : "Поле не выбрано")}
              </strong>
              {field?.address && field.title && <p>{field.address}</p>}
              {coords && (
                <button
                  className="pf-inline"
                  onClick={() =>
                    openMapsLocation(
                      "https://www.google.com/maps/search/?api=1&query=" +
                        encodeURIComponent(coords.latitude + "," + coords.longitude),
                    )
                  }
                >
                  На карте <ExternalLink size={15} />
                </button>
              )}
            </div>
          </div>
          <p>Это место будет выбрано для новых личных игр. У клуба своё домашнее поле.</p>
          <button className="games-action" onClick={() => setModal("catalog")}>
            <Search size={20} />
            Выбрать из каталога
          </button>
        </>
      )}
      <div className="ac-actions">
        <button className={payment ? "games-action" : "games-secondary"} onClick={() => setModal("edit")}>
          {payment ? <CreditCard size={19} /> : <Pencil size={18} />}
          {payment
            ? exists
              ? "Изменить реквизиты"
              : "Добавить реквизиты"
            : exists
              ? "Изменить адрес"
              : "Указать вручную"}
        </button>
        {exists && (
          <button
            className="ac-delete"
            onClick={() => setModal("clear")}
            aria-label={payment ? "Удалить реквизиты" : "Удалить домашнюю площадку"}
          >
            <Trash2 size={19} />
            Удалить
          </button>
        )}
      </div>
      <Presence>{modal === "catalog" && (
        <FieldPicker
          mode="home"
          city={city}
          fixedCity={false}
          close={close}
          choose={({ location }) => {
            setCandidate(location);
            setModal("edit");
          }}
        />
      )}</Presence>
      <Presence>{modal === "edit" && (
        <ModalSheet open className="games-sheet pf-sheet ac-sheet board-form" title={title} onClose={close}>
          <form
            className="ac-form"
            onSubmit={(e) => {
              e.preventDefault();
              setError("");
              const data = new FormData(e.currentTarget);
              if (payment) {
                const card_number = formatCardInput(String(data.get("card")));
                const recipient = String(data.get("receiver")).trim();
                const invalid = cardNumberError(card_number, limits);
                if (invalid || !card_number || !recipient)
                  return setError(invalid || "Укажите номер карты и получателя");
                void save({ default_payment_details: { card_number, recipient } });
              } else {
                const point = fieldCoordinates(String(data.get("latitude")), String(data.get("longitude")));
                if (!point) return setError("Проверьте широту и долготу поля.");
                const title = String(data.get("title")).trim(),
                  address = String(data.get("address")).trim();
                if (
                  title.length > limits.max_location_title_length ||
                  address.length > limits.max_address_length
                )
                  return setError("Сократите название или адрес поля.");
                void save({ default_location: { title, address, ...point } });
              }
            }}
          >
            {payment ? (
              <CardInputs limits={limits} details={savedCard} busy={busy} />
            ) : (
              <LocationInputs limits={limits} field={candidate ?? field} busy={busy} />
            )}
            {error && <small role="alert">{error}</small>}
            <button type="submit" className="games-action" disabled={busy}>
              <Check size={19} />
              {busy ? "Сохраняем…" : payment ? "Сохранить реквизиты" : "Сохранить поле"}
            </button>
          </form>
        </ModalSheet>
      )}</Presence>
      <Presence>{modal === "clear" && (
        <ModalSheet
          open
          onClose={close}
          className="games-sheet pf-sheet ac-sheet board-form"
          title={payment ? "Удалить реквизиты?" : "Удалить домашнюю площадку?"}
        >
          <p>
            {payment
              ? "В следующий раз при сборе оплаты понадобится указать реквизиты."
              : "При создании личной игры этот адрес больше не будет подставляться из профиля."}
          </p>
          {error && <small role="alert">{error}</small>}
          <div className="row wrap">
            <button
              className="btn danger"
              disabled={busy}
              onClick={() =>
                void save(
                  payment
                    ? { default_payment_details: { card_number: "", recipient: "" } }
                    : { default_location: null },
                )
              }
            >
              {busy ? "Удаляем…" : "Удалить"}
            </button>
            <button className="btn ghost" disabled={busy} onClick={close}>
              Отмена
            </button>
          </div>
        </ModalSheet>
      )}</Presence>
    </>
  );
}

function CardInputs({ limits, details, busy }: { limits: FieldLimits; details?: Details; busy: boolean }) {
  const [number, setNumber] = useState(() => formatCardInput(details?.card_number || ""));
  return (
    <>
      <label>
        Номер карты
        <input
          name="card"
          type="text"
          required
          inputMode="numeric"
          autoComplete="off"
          maxLength={limits.max_card_length}
          placeholder="0000 0000 0000 0000"
          value={number}
          onChange={(e) => setNumber(formatCardInput(e.target.value))}
          disabled={busy}
        />
      </label>
      <label>
        Получатель
        <input
          name="receiver"
          type="text"
          required
          autoComplete="off"
          maxLength={limits.max_recipient_length}
          placeholder="Имя и фамилия"
          defaultValue={details?.recipient}
          disabled={busy}
        />
      </label>
    </>
  );
}
function LocationInputs({
  limits,
  field,
  busy,
}: {
  limits: FieldLimits;
  field?: ClubLocation;
  busy: boolean;
}) {
  return (
    <>
      <label>
        Название поля
        <input
          name="title"
          maxLength={limits.max_location_title_length}
          placeholder="Арена Спорт"
          defaultValue={field?.title}
          disabled={busy}
        />
      </label>
      <label>
        Адрес
        <input
          name="address"
          maxLength={limits.max_address_length}
          placeholder="ул. Спортивная, 1"
          defaultValue={field?.address}
          disabled={busy}
        />
      </label>
      <div className="ac-coords">
        <label>
          Широта
          <input
            name="latitude"
            type="number"
            required
            step="any"
            min={-90}
            max={90}
            placeholder="48.5079"
            defaultValue={field?.latitude ?? ""}
            disabled={busy}
          />
        </label>
        <label>
          Долгота
          <input
            name="longitude"
            type="number"
            required
            step="any"
            min={-180}
            max={180}
            placeholder="32.2623"
            defaultValue={field?.longitude ?? ""}
            disabled={busy}
          />
        </label>
      </div>
      <small>Для сохранения нужны обе координаты. Бронь при этом не создаётся.</small>
    </>
  );
}
