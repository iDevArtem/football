import { useEffect, useState } from "react";
import { ChevronRight, MapPin } from "lucide-react";
import { apiRequest } from "../../api/client";
import { ALL_CITIES, useCityFilter } from "../../hooks/useCityFilter";
import type { ClubSummary, GameSummary, FieldLimits } from "../../types/domain";
import { CityPicker } from "../ui/CityPicker";
import { useToast } from "../ui/ToastContext";
import { ModalSheet } from "../ui/ModalSheet";

export function AccountCity({
  city,
  limits,
  configLoaded,
}: {
  city?: string | null;
  limits?: FieldLimits;
  configLoaded: boolean;
}) {
  const { toast } = useToast();
  const { selectedCity, setSelectedCity, availableCities, registerCities } = useCityFilter();
  const [cityOpen, setCityOpen] = useState(false);

  useEffect(() => {
    if (!cityOpen) return;
    let cancelled = false;
    registerCities([city]);
    apiRequest<ClubSummary[]>("/clubs/my")
      .then((clubs) => {
        if (!cancelled) registerCities(clubs.map((c) => c.city));
      })
      .catch(() => {
        /* The picker also accepts typed cities. */
      });
    return () => {
      cancelled = true;
    };
  }, [cityOpen, city, registerCities]);

  useEffect(() => {
    if (!configLoaded || !cityOpen || availableCities.length > 0) {
      return;
    }
    let cancelled = false;
    Promise.allSettled([
      apiRequest<GameSummary[]>("/games/public"),
      apiRequest<ClubSummary[]>(limits ? `/clubs?limit=${limits.max_clubs_per_page}` : "/clubs"),
    ]).then(([gamesRes, clubsRes]) => {
      if (cancelled) return;
      const cities: (string | null | undefined)[] = [];
      if (gamesRes.status === "fulfilled" && Array.isArray(gamesRes.value)) {
        for (const game of gamesRes.value) {
          cities.push(game.city);
        }
      }
      if (clubsRes.status === "fulfilled" && Array.isArray(clubsRes.value)) {
        for (const club of clubsRes.value) {
          cities.push(club.city);
        }
      }
      if (cities.length > 0) {
        registerCities(cities);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [cityOpen, availableCities.length, registerCities, limits, configLoaded]);

  return (
    <>
      <button className="pf-privacy" onClick={() => setCityOpen(true)} aria-haspopup="dialog">
        <MapPin size={21} />
        <span>
          {selectedCity}
          <small>Город для афиши и каталогов</small>
        </span>
        <ChevronRight size={17} />
      </button>
      <ModalSheet
        open={cityOpen}
        title="Город показа"
        className="games-sheet pf-sheet"
        onClose={() => setCityOpen(false)}
      >
        <p>Город для афиши и каталогов на этом устройстве. Город в профиле останется прежним.</p>
        <CityPicker
          suggested={[city]}
          city={selectedCity === ALL_CITIES ? "" : selectedCity}
          onPick={(city) => {
            setSelectedCity(city);
            setCityOpen(false);
            toast(city || ALL_CITIES);
          }}
        />
      </ModalSheet>
    </>
  );
}
