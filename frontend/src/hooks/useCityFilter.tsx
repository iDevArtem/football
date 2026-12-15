// frontend/src/hooks/useCityFilter.tsx
import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";

export const ALL_CITIES = "Все города";
const STORAGE_KEY = "football_city";

interface CityFilterContextValue {
  selectedCity: string;
  setSelectedCity: (city: string) => void;
  availableCities: string[];
  registerCities: (cities: (string | null | undefined)[]) => void;
}

const CityFilterContext = createContext<CityFilterContextValue | null>(null);

function readStoredCity(): string {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)?.trim();
    return saved || ALL_CITIES;
  } catch {
    return ALL_CITIES;
  }
}

export function CityFilterProvider({ children }: { children: React.ReactNode }) {
  const [selectedCity, setSelectedCityState] = useState<string>(readStoredCity);
  const [availableCities, setAvailableCities] = useState<string[]>([]);

  const setSelectedCity = useCallback((city: string) => {
    const normalized = city.trim() || ALL_CITIES;
    setSelectedCityState(normalized);
    try {
      localStorage.setItem(STORAGE_KEY, normalized);
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }, []);

  const registerCities = useCallback((cities: (string | null | undefined)[]) => {
    setAvailableCities((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const raw of cities) {
        const city = typeof raw === "string" ? raw.trim() : "";
        if (city && city !== ALL_CITIES && !next.has(city)) {
          next.add(city);
          changed = true;
        }
      }
      if (!changed) return prev;
      return Array.from(next).sort((a, b) => a.localeCompare(b, "ru"));
    });
  }, []);

  const value = useMemo<CityFilterContextValue>(
    () => ({
      selectedCity,
      setSelectedCity,
      availableCities,
      registerCities,
    }),
    [selectedCity, setSelectedCity, availableCities, registerCities]
  );

  return (
    <CityFilterContext.Provider value={value}>
      {children}
    </CityFilterContext.Provider>
  );
}

export function useCityFilter(): CityFilterContextValue {
  const ctx = useContext(CityFilterContext);
  if (!ctx) {
    throw new Error("useCityFilter must be used within a CityFilterProvider");
  }
  return ctx;
}
