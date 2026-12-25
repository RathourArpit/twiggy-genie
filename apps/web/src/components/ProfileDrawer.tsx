"use client";

import { type FormEvent, useEffect, useState } from "react";
import { X } from "lucide-react";
import { ALLERGENS, CITIES, DIETS, type City, type Diet, type UserProfile } from "@/lib/types";

export function ProfileDrawer({
  user,
  onClose,
  onSave,
}: {
  user: UserProfile;
  onClose: () => void;
  onSave: (patch: Record<string, unknown>) => Promise<void>;
}) {
  const [city, setCity] = useState<City>(user.city);
  const [diet, setDiet] = useState<Diet>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState<number>(user.default_budget);
  const [address, setAddress] = useState(user.address);
  const [addressTouched, setAddressTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const toggle = (a: string) =>
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");

    const trimmedAddress = address.trim();
    const cityChangedWithoutCustomAddress = city !== user.city && !addressTouched;
    if (!cityChangedWithoutCustomAddress && trimmedAddress.length < 4) {
      setError("Delivery address must be at least 4 characters.");
      return;
    }
    if (!Number.isFinite(budget) || budget < 50 || budget > 50000) {
      setError("Default budget must be between ₹50 and ₹50,000.");
      return;
    }

    const patch: Record<string, unknown> = {
      city,
      diet,
      allergens,
      default_budget: Math.round(budget),
    };
    // Omit address when switching cities without editing it so the API assigns the new city's sample address
    if (!cityChangedWithoutCustomAddress) {
      patch.address = trimmedAddress;
    }

    setSaving(true);
    try {
      await onSave(patch);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save profile.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/30 flex justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-sm bg-white h-full p-5 shadow-xl flex flex-col">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-semibold text-stone-900">Safety & Delivery Profile</h2>
          <button type="button" onClick={onClose} className="p-1 hover:bg-stone-100 rounded-lg" aria-label="Close profile">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={submit} className="space-y-4 text-sm flex-1 overflow-y-auto">
          <div>
            <label className="block text-xs text-stone-500 mb-1">City</label>
            <select
              value={city}
              onChange={(e) => setCity(e.target.value as City)}
              className="w-full rounded-lg border border-stone-300 px-3 py-2 bg-white"
            >
              {CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs text-stone-500 mb-1">Saved Delivery Address</label>
            <textarea
              rows={2}
              value={address}
              onChange={(e) => {
                setAddress(e.target.value);
                setAddressTouched(true);
              }}
              className="w-full rounded-lg border border-stone-300 px-3 py-2"
            />
            {city !== user.city && !addressTouched && (
              <p className="mt-1 text-[11px] text-twiggy-700">
                City changed — saving without editing will switch this to a default {city} address.
              </p>
            )}
          </div>
          <div>
            <label className="block text-xs text-stone-500 mb-1">Diet (hard-enforced in code)</label>
            <select
              value={diet}
              onChange={(e) => setDiet(e.target.value as Diet)}
              className="w-full rounded-lg border border-stone-300 px-3 py-2 bg-white"
            >
              {DIETS.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs text-stone-500 mb-1">Allergens (hard-blocked in code)</label>
            <div className="flex flex-wrap gap-1.5">
              {ALLERGENS.map((a) => (
                <button
                  type="button"
                  key={a}
                  onClick={() => toggle(a)}
                  className={`rounded-full px-2.5 py-1 text-xs border ${
                    allergens.includes(a)
                      ? "bg-rose-50 border-rose-300 text-rose-700 font-medium"
                      : "border-stone-200 text-stone-600"
                  }`}
                >
                  {a}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-xs text-stone-500 mb-1">Default Budget (₹)</label>
            <input
              type="number"
              min={50}
              max={50000}
              value={Number.isFinite(budget) ? budget : ""}
              onChange={(e) => setBudget(e.target.value === "" ? NaN : Number(e.target.value))}
              className="w-full rounded-lg border border-stone-300 px-3 py-2"
            />
          </div>

          {error && (
            <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-xl bg-twiggy-600 hover:bg-twiggy-700 text-white py-2.5 font-medium disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save Profile"}
          </button>
        </form>
      </div>
    </div>
  );
}
