import { ErrorState, LoadingState } from "../ui/Feedback";
import { useState } from "react";
import { useGameData } from "../../hooks/useGameData";
import type { Preview } from "../../types/finance";
import { cash, money, useVenueActions } from "../venues/shared";
import { date, val } from "../community/shared";
import { Amount, form } from "./shared";

const states: Record<string, string> = {
  trial: "Пробный период",
  active: "Действует",
  free: "Бесплатный",
  cancelled: "Остановлен",
  expired: "Срок истёк",
};
const features: Record<string, string> = {
  analytics: "Аналитика",
  profile_style: "Оформление профиля",
  promotion: "Продвижение",
  exports: "Выгрузки",
  history: "История",
};
export default function PreviewPanel() {
  const path = "/finance/preview";
  const feed = useGameData<Preview>(path, 30000);
  const { run, error, busy } = useVenueActions(path, feed.refresh);
  const [quote, setQuote] = useState<{ fee: number; reversal: number; remaining: number }>();
  const [mode, setMode] = useState("trial");
  const data = feed.data;
  if (!data) return feed.error ? <ErrorState retry={feed.refresh}>{feed.error}</ErrorState> : <LoadingState>Загружаем условия…</LoadingState>;
  const { version, subscription: s } = data;
  const active = ["trial", "active"].includes(data.state);
  const act = (action: string, extra?: object) => run("", { version, action, ...extra });
  return (
    <fieldset className="cm-body" disabled={busy}>
      <section className="fb-panel fb">
        <h2>Проверка тарифов</h2>
        <p>
          Все функции пилота бесплатны. Здесь вы проверяете условия на своём тестовом примере. Доступы
          пользователей, выдача и расчёты не меняются.
        </p>
        {(error || feed.error) && <small role="alert">{error || feed.error}</small>}
        <b>
          {s ? data.plans[s.plan] : "Free"} · {states[data.state]}
        </b>
        {s && <small>Срок до {date(s.until)}</small>}
        <form
          className="fb"
          onSubmit={(e) => {
            const f = form(e);
            void act(mode, {
              plan: val(f, "plan") || null,
              days: Number(f.get("days")),
              code: val(f, "code") || null,
              limit: Number(f.get("limit") || 1),
            });
          }}
        >
          <label>
            Проверить
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="trial">Начать пробный период</option>
              <option value="renew">Подключить или продлить</option>
              <option value="create_code">Выпустить промокод</option>
              <option value="promo">Применить промокод</option>
            </select>
          </label>
          {mode !== "promo" && (
            <label>
              Тариф
              <select name="plan">
                {Object.entries(data.plans).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(mode === "promo" || mode === "create_code") && (
            <label>
              Промокод
              <input name="code" required minLength={3} maxLength={24} pattern="[a-zA-Z0-9_\-]{3,24}" />
            </label>
          )}
          {mode === "create_code" && (
            <label>
              Лимит применений
              <input type="number" name="limit" required min={1} max={10000} defaultValue={1} />
            </label>
          )}
          <label>
            Срок, дней
            <input type="number" min={1} max={365} required name="days" defaultValue={14} />
          </label>
          <button className="fb-action">Применить в примере</button>
        </form>
        {active && (
          <div className="cm-row">
            <button className="btn secondary" onClick={() => void act("expire")}>
              Завершить период
            </button>
            <button className="btn secondary" onClick={() => void act("cancel")}>
              Отменить подписку
            </button>
          </div>
        )}
        {Object.entries(data.codes).map(([k, v]) => (
          <small key={k}>
            {k} · {data.plans[v.plan]} · {v.used} из {v.limit} · до {date(v.until)}
          </small>
        ))}
      </section>
      <section className="fb-panel fb">
        <h2>Возможности и квоты</h2>
        {Object.entries(data.features).map(([k, v]) => (
          <div key={k} className="cm-row">
            <span>
              {features[k]} · {v == null ? "без лимита" : (data.used[k] || 0) + " из " + v}
            </span>
            {active && k !== "history" && (
              <button className="btn secondary" onClick={() => void act("use", { feature: k })}>
                Проверить использование
              </button>
            )}
          </div>
        ))}
        {active &&
          data.usage
            .filter((x) => !x.released && s?.period === x.period)
            .map((x) => (
              <button
                className="btn secondary"
                key={x.id}
                onClick={() => void act("release", { target: x.id })}
              >
                Снять резерв · {features[x.feature]}
              </button>
            ))}
      </section>
      <section className="fb-panel fb">
        <h2>Расчёт комиссии</h2>
        <form
          className="fb"
          onChange={() => setQuote(undefined)}
          onSubmit={async (e) => {
            const f = form(e);
            setQuote(
              await run<{ fee: number; reversal: number; remaining: number }>("/commission", {
                amount: cash(f.get("amount")),
                returned: cash(f.get("returned")),
                rate: cash(f.get("rate")),
                kind: val(f, "kind"),
                side: val(f, "side"),
              }),
            );
          }}
        >
          <div className="fb-inputs">
            <label>
              За что
              <select name="kind">
                <option value="booking">Аренда</option>
                <option value="service">Услуга</option>
              </select>
            </label>
            <label>
              Кто платит
              <select name="side">
                <option value="provider">Исполнитель</option>
                <option value="client">Клиент</option>
              </select>
            </label>
            <Amount label="Стоимость, ₴" />
            <Amount label="Возврат, ₴" name="returned" zero value={0} />
            <label>
              Ставка, %
              <input type="number" name="rate" min="0" max="100" step="0.01" required defaultValue={0} />
            </label>
          </div>
          <button className="btn secondary">Рассчитать без списания</button>
        </form>
        {quote && (
          <p role="status">
            Комиссия {money(quote.fee)} · К возврату {money(quote.reversal)} · Остаток{" "}
            {money(quote.remaining)}
          </p>
        )}
      </section>
    </fieldset>
  );
}
