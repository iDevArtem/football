import { Link } from "react-router-dom";
import { ArrowLeft, Bell, BriefcaseBusiness, CalendarDays, MapPin, Wallet } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { useGameData } from "../../hooks/useGameData";
import { workDestinations } from "./navigation";

const sections = [
  ["desk", "Кабинет", BriefcaseBusiness],
  ["orders", "Занятия", CalendarDays],
  ["venues", "Объекты", MapPin],
  ["finance", "Расчёты", Wallet],
] as const;
export type WorkSection = keyof typeof workDestinations;

export function WorkNavigation({ section }: { section: WorkSection }) {
  const { user } = useAuth();
  const count = useGameData<{ unread: number }>(
    user && section !== "inbox" ? "/community/inbox?scope=work&summary=true" : null, 60000,
  ).data?.unread;
  const title = count ? "Заявки клиентов · непрочитанных " + count : "Заявки клиентов";
  return (
    <>
      <Link className="call-location work-exit" to="/cabinet/profile" aria-label="Вернуться к игре">
        <ArrowLeft size={19} /><span>К игре</span>
      </Link>
      <div className="field-dock">
        <nav className="scene-links" aria-label="Рабочая панель">
          {sections.map(([key, label, Icon]) => (
            <Link key={key} to={workDestinations[key][0]} aria-current={section === key ? "page" : undefined} title={label}>
              <Icon aria-hidden="true" /><span>{label}</span>
            </Link>
          ))}
        </nav>
      </div>
      <Link className="games-history work-inbox" to={workDestinations.inbox[0]}
        aria-current={section === "inbox" ? "page" : undefined} title={title} aria-label={title}>
        <Bell size={20} />
        {!!count && <b>{count > 99 ? "99+" : count}</b>}
      </Link>
    </>
  );
}
