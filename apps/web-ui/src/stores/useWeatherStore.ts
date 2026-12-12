import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { WeatherSnapshot } from "../utils/weather";

export type WeatherMood = "dreamy" | "cinematic";

type WeatherStoreState = {
  weatherEnabled: boolean;
  temperatureEnabled: boolean;
  weatherMood: WeatherMood;
  weatherParticleClarity: number;
  weather: WeatherSnapshot | null;
};

type WeatherStoreActions = {
  setWeather: (nextWeather: WeatherSnapshot | null) => void;
};

type WeatherStore = WeatherStoreState & WeatherStoreActions;

const initialState: WeatherStoreState = {
  weatherEnabled: true,
  temperatureEnabled: true,
  weatherMood: "dreamy",
  weatherParticleClarity: 70,
  weather: null,
};

export const useWeatherStore = create<WeatherStore>()(
  persist(
    (set) => ({
      ...initialState,
      setWeather: (nextWeather) => {
        set((prevState) => {
          if (
            prevState.weather?.temperature === nextWeather?.temperature &&
            prevState.weather?.weatherCode === nextWeather?.weatherCode &&
            prevState.weather?.isDay === nextWeather?.isDay
          ) {
            return prevState;
          }
          return { weather: nextWeather };
        });
      },
    }),
    {
      name: "focus-web-weather",
      partialize: (state) => ({
        weatherEnabled: state.weatherEnabled,
        temperatureEnabled: state.temperatureEnabled,
        weatherMood: state.weatherMood,
        weatherParticleClarity: state.weatherParticleClarity,
      }),
    }
  )
);
