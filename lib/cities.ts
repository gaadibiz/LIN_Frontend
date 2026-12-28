// The cities offered in every City dropdown of the loan form.
export const CITY_OPTIONS = [
  "Mumbai",
  "Delhi",
  "Bangalore",
  "Hyderabad",
  "Ahmedabad",
  "Chennai",
  "Kolkata",
  "Pune",
  "Chandigarh",
  "Coimbatore",
  "Lucknow",
  "Patna",
  "Bhubaneswar",
  "Nagpur",
  "Indore",
  "Others",
];

/** The option for a saved city, ignoring case: "PUNE" -> "Pune". Unlisted cities stay as they are. */
export const toCityOption = (city?: string | null): string => {
  const saved = (city ?? "").trim();
  return (
    CITY_OPTIONS.find((option) => option.toLowerCase() === saved.toLowerCase()) ??
    saved
  );
};
