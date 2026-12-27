import { Disclosure } from "../ui/Presence";
import { useState } from "react";
import { resizeAndCompressImage } from "../ui/ImageUploadField";
import { uploadMedia } from "../../api/client";
import type { Hours, Tariff, Detail } from "../../types/venues";
import { days, text, words, cash, money, Photos, type Props, type Run } from "./shared";

function Windows({ initial, rates = false }: { initial: (Hours | Tariff)[]; rates?: boolean }) {
  const empty = { days: [0, 1, 2, 3, 4, 5, 6], start: "08:00", end: "22:00" };
  const [rows, setRows] = useState((initial ?? (rates ? [] : [empty])).map((v, key) => ({ key, v })));
  const prefix = rates ? "tariff" : "hours";
  return (
    <div className="fb">
      <b>{rates ? "Особые тарифы" : "Часы работы"}</b>
      {rates && (
        <small>
          Цена на дату важнее недельного тарифа. Среди одинаковых условий действует первая строка.
        </small>
      )}
      {rows.map(({ key, v }, i) => (
        <div className="fb cm-offer" key={key}>
          <input type="hidden" name={prefix} value={key} />
          {rates && (
            <label>
              Отдельная дата, если нужна
              <input type="date" name={prefix + key + "date"} defaultValue={(v as Tariff).date} />
            </label>
          )}
          <div className="vn-days">
            {days.map((d, j) => (
              <label key={d}>
                <input
                  type="checkbox"
                  name={prefix + key + "days"}
                  value={j}
                  defaultChecked={v.days.includes(j)}
                />
                <span>{d}</span>
              </label>
            ))}
          </div>
          <div className="fb-inputs">
            <label>
              С<input type="time" name={prefix + key + "start"} required defaultValue={v.start} />
            </label>
            <label>
              До
              <input
                type="time"
                name={prefix + key + "end"}
                required
                defaultValue={v.end === "24:00" ? "00:00" : v.end}
              />
            </label>
          </div>
          {rates && (
            <label>
              Цена, ₴/ч
              <input
                name={prefix + key + "rate"}
                type="number"
                min="0"
                step="0.01"
                max={100000}
                required
                defaultValue={(v as Tariff).rate / 100 || 0}
              />
            </label>
          )}
          <button
            type="button"
            className="btn ghost"
            onClick={() => setRows(rows.filter((_, j) => i !== j))}
          >
            Убрать интервал
          </button>
        </div>
      ))}
      <button
        type="button"
        className="btn secondary"
        onClick={() => setRows([...rows, { key: Date.now(), v: empty }])}
      >
        + {rates ? "Тариф" : "Интервал"}
      </button>
      {!rates && (
        <small>
          00:00 в конце означает полночь. Добавьте два интервала для дня с перерывом. Без интервалов
          площадка закрыта.
        </small>
      )}
    </div>
  );
}

function windows(f: FormData, k: string) {
  return f.getAll(k).map((id) => {
    const name = k + id;
    const end = text(f, name + "end");
    const date = text(f, name + "date");
    return {
      days: date ? [0, 1, 2, 3, 4, 5, 6] : f.getAll(name + "days").map(Number),
      start: text(f, name + "start"),
      end: end === "00:00" ? "24:00" : end,
      ...(k === "tariff" ? { date: date || null, rate: cash(f.get(name + "rate")) } : {}),
    };
  });
}

export function Editor({
  data,
  run,
  sid,
  done,
}: {
  data?: Detail;
  run: Run;
  sid?: string;
  done?: (id: string) => void;
}) {
  const v = data?.venue,
    s = data?.spaces[sid];
  const item = sid ? s : v;
  const [images, setImages] = useState(item?.photos ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      className="fb"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        const f = new FormData(e.currentTarget);
        const shared = {
          name: text(f, "name"),
          description: text(f, "description"),
          photos: images,
          hours: windows(f, "hours"),
          holidays: words(f, "holidays"),
          amenities: text(f, "amenities"),
          rules: text(f, "rules"),
          published: sid || !data || data.admin ? f.has("published") : v.published,
        };
        const body = sid
          ? {
              space: {
                ...shared,
                sports: ["football"],
                size: text(f, "size"),
                capacity: Number(f.get("capacity")),
                surface: text(f, "surface"),
                equipment: text(f, "equipment"),
                lights: f.has("lights"),
                manual: f.has("manual"),
                rate: cash(f.get("rate")),
                tariffs: windows(f, "tariff"),
                buffer: Number(f.get("buffer")),
                deposit: Number(f.get("deposit")),
                hold: Number(f.get("hold")),
                cancel_hours: Number(f.get("cancel")),
              },
            }
          : {
              venue: {
                ...shared,
                city: text(f, "city"),
                address: text(f, "address"),
                lat: Number(f.get("lat")),
                lng: Number(f.get("lng")),
                zone: text(f, "zone"),
                contact: text(f, "contact"),
                managers: words(f, "managers"),
              },
            };
        const res = await run(data ? "/settings" : "", {
          ...body,
          id: s ? sid : undefined,
          version: data?.config,
        });
        if (res) done?.(res.id);
      }}
    >
      <label>
        Название
        <input name="name" required maxLength={64} defaultValue={item?.name} />
      </label>
      {sid ? (
        <>
          <div className="fb-inputs">
            <label>
              Размеры
              <input name="size" placeholder="40 × 20 м" defaultValue={s?.size} />
            </label>
            <label>
              Вместимость
              <input
                name="capacity"
                type="number"
                min={1}
                max={10000}
                required
                defaultValue={s?.capacity ?? 15}
              />
            </label>
          </div>
          <label>
            Покрытие
            <input name="surface" defaultValue={s?.surface} />
          </label>
          <label>
            Инвентарь
            <input name="equipment" defaultValue={s?.equipment} />
          </label>
          <label className="fb-check">
            <input type="checkbox" name="lights" defaultChecked={s?.lights} />
            Освещение
          </label>
        </>
      ) : (
        <>
          <label>
            Город
            <input name="city" required defaultValue={v?.city} />
          </label>
          <label>
            Адрес
            <input name="address" required defaultValue={v?.address} />
          </label>
          <div className="fb-inputs">
            <label>
              Широта
              <input
                name="lat"
                type="number"
                step="any"
                min={-90}
                max={90}
                required
                defaultValue={v?.lat}
              />
            </label>
            <label>
              Долгота
              <input
                name="lng"
                type="number"
                step="any"
                min={-180}
                max={180}
                required
                defaultValue={v?.lng}
              />
            </label>
          </div>
          <label>
            Часовой пояс
            <input name="zone" required defaultValue={v?.zone ?? "Europe/Kyiv"} />
          </label>
          <label>
            Публичный контакт
            <input name="contact" defaultValue={v?.contact} />
          </label>
          {(!data || data.admin) && (
            <label>
              ID управляющих через запятую
              <textarea name="managers" defaultValue={v?.managers?.join(", ")} />
              <small>
                Управляющие видят клиентов и платежи этого объекта. Уберите ID, чтобы отозвать доступ.
              </small>
            </label>
          )}
        </>
      )}
      <label>
        Описание
        <textarea name="description" maxLength={1500} defaultValue={item?.description} />
      </label>
      <label>
        Удобства и услуги
        <textarea
          name="amenities"
          placeholder="Душевые, раздевалки, парковка…"
          defaultValue={item?.amenities}
        />
      </label>
      <label>
        Правила посещения и возврата
        <textarea name="rules" maxLength={1000} defaultValue={item?.rules} />
      </label>
      <Photos items={images} />
      {images.map((url, i) => (
        <button
          type="button"
          className="btn secondary"
          key={url}
          onClick={() => setImages(images.filter((x) => x !== url))}
        >
          Убрать фото {i + 1}
        </button>
      ))}
      {images.length < 8 && (
        <label>
          Добавить фото · PNG, JPEG, WebP
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            disabled={busy}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              e.target.value = "";
              setBusy(true);
              setError("");
              try {
                const result = await uploadMedia(await resizeAndCompressImage(file), "venue");
                setImages((old) => [...old, result.url]);
              } catch (err) {
                setError(err instanceof Error ? err.message : "Не удалось загрузить фото");
              } finally {
                setBusy(false);
              }
            }}
          />
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <Windows initial={item?.hours} />
      <label>
        Выходные и праздники через запятую
        <textarea
          name="holidays"
          placeholder="2027-01-01, 2027-01-07"
          defaultValue={item?.holidays.join(", ")}
        />
      </label>
      {sid && (
        <>
          <label>
            Базовая аренда, ₴/ч
            <input
              name="rate"
              type="number"
              min={0}
              step="0.01"
              max={100000}
              required
              defaultValue={s ? s.rate / 100 : 0}
            />
          </label>
          <Windows rates initial={s?.tariffs} />
          <label>
            Перерыв после аренды, мин
            <input type="number" name="buffer" min={0} max={180} required defaultValue={s?.buffer ?? 0} />
          </label>
          <label className="fb-check">
            <input type="checkbox" name="manual" defaultChecked={s?.manual} />
            Сначала одобрить заявку вручную
          </label>
          <label>
            Предоплата, % · 0 для оплаты на месте
            <input
              name="deposit"
              type="number"
              min={0}
              max={100}
              required
              defaultValue={s?.deposit ?? 0}
            />
          </label>
          <label>
            Резерв до оплаты, мин
            <input name="hold" type="number" min={1} max={1440} required defaultValue={s?.hold ?? 30} />
          </label>
          <label>
            Бесплатная отмена за сколько часов
            <input
              name="cancel"
              type="number"
              min={0}
              max={720}
              required
              defaultValue={s?.cancel_hours ?? 24}
            />
          </label>
        </>
      )}
      {(sid || !data || data.admin) && (
        <label className="fb-check">
          <input name="published" type="checkbox" defaultChecked={item?.published ?? true} />
          Показывать в каталоге
        </label>
      )}
      <button className="fb-action" disabled={busy}>
        {busy ? "Загрузка…" : "Сохранить"}
      </button>
    </form>
  );
}

export function Management({ data, run }: Props) {
  const [open, setOpen] = useState("");
  const options = [
    ["venue", "Настройки объекта"],
    ["new", "Добавить площадку"],
    ...Object.entries(data.spaces).map(([id, s]) => [id, s.name + (s.published ? "" : " · скрыта")]),
  ];
  return (
    <section className="fb-panel">
      <h2>Объект и площадки</h2>
      {options.map(([id, label]) => (
        <div className="fb" key={id}>
          <button
            className="btn secondary"
            aria-expanded={open === id}
            onClick={() => setOpen(open === id ? "" : id)}
          >
            {label}
          </button>
          <Disclosure open={open === id}>
            <Editor
              key={data.config}
              data={data}
              run={run}
              sid={id === "venue" ? undefined : id}
              done={() => setOpen("")}
            />
          </Disclosure>
        </div>
      ))}
    </section>
  );
}

export function Clients({ data, run }: Props) {
  const [id, setId] = useState("");
  const c = data.clients[id];
  const [search, setSearch] = useState("");
  return (
    <section className="fb-panel">
      <h2>Клиенты объекта</h2>
      <input
        aria-label="Поиск клиента"
        placeholder="Имя или контакт"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {Object.entries(data.clients)
        .filter(([, c]) => (c.name + " " + c.contact).toLowerCase().includes(search.toLowerCase()))
        .map(([key, c]) => (
          <button className="btn secondary" key={key} onClick={() => setId(key)}>
            {c.name} · {c.rate != null ? money(c.rate) + "/ч" : "Обычный тариф"}
          </button>
        ))}
      <button className="btn ghost" onClick={() => setId("")}>
        + Новый клиент
      </button>
      <form
        key={id + data.config}
        className="fb"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const f = new FormData(form);
          if (
            await run("/settings", {
              version: data.config,
              id: id || text(f, "id") || null,
              client: {
                name: text(f, "name"),
                contact: text(f, "contact"),
                rate: text(f, "rate") ? cash(f.get("rate")) : null,
                space: text(f, "space") || null,
              },
            })
          ) {
            form.reset();
            setId("");
          }
        }}
      >
        {!id && (
          <label>
            ID аккаунта, если есть
            <input name="id" pattern="[a-f0-9]{24}" />
          </label>
        )}
        <label>
          Имя
          <input required name="name" defaultValue={c?.name} />
        </label>
        <label>
          Контакт для администратора
          <input name="contact" defaultValue={c?.contact} />
        </label>
        <label>
          Индивидуальная цена, ₴/ч
          <input
            name="rate"
            type="number"
            min={0}
            max={100000}
            step="0.01"
            placeholder="По тарифу площадки"
            defaultValue={c?.rate == null ? "" : c.rate / 100}
          />
        </label>
        <label>
          Применять для
          <select name="space" defaultValue={c?.space ?? ""}>
            <option value="">Всех площадок</option>
            {Object.entries(data.spaces).map(([id, s]) => (
              <option key={id} value={id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <button className="fb-action">Сохранить клиента</button>
      </form>
    </section>
  );
}
