// Times are kept to the hundredth of a second; the API stores them the same way.
export const hundredths = (t: number) => Math.round(t * 100) / 100;

// How a clock rounds the seconds it shows.
export type Rounding = "down" | "nearest";

// A point in time in whole seconds, rounded as the site's clock is: "0:31", "12:05", "1:02:05".
export const formatClock = (totalSeconds: number, rounds: Rounding) => {
  const total = Math.max(0, rounds === "nearest" ? Math.round(totalSeconds) : Math.floor(totalSeconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
};

// A length: "30 s", "2 min", "2 min 5 s".
export const formatLength = (totalSeconds: number) => {
  const total = Math.max(0, Math.round(totalSeconds));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (!minutes) return `${seconds} s`;
  return seconds ? `${minutes} min ${seconds} s` : `${minutes} min`;
};
