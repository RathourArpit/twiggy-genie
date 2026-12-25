"use client";

import { type FormEvent, useState } from "react";
import { Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { ALLERGENS, CITIES, DIETS, type City, type Diet, type UserProfile } from "@/lib/types";

export function AuthModal({
  onAuth,
}: {
  onAuth: (token: string, user: UserProfile) => void;
}) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [city, setCity] = useState<City>("Bengaluru");
  const [diet, setDiet] = useState<Diet>("veg");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [budget, setBudget] = useState<number>(500);
  const [address, setAddress] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const toggleAllergen = (a: string) =>
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));

  const switchMode = (next: "login" | "signup") => {
    setMode(next);
    setError("");
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");

    if (mode === "signup" && (!Number.isFinite(budget) || budget < 50 || budget > 50000)) {
      setError("Default budget must be between ₹50 and ₹50,000.");
      return;
    }

    setLoading(true);
    try {
      const res =
        mode === "login"
          ? await api.login(email.trim(), password)
          : await api.signup({
              email: email.trim(),
              password,
              name: name.trim(),
              city,
              diet,
              allergens,
              default_budget: Math.round(budget),
              address: address.trim() || undefined,
            });
      onAuth(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoading(false);
    }
  };

  const handleDemoLogin = async () => {
    setError("");
    setLoading(true);
    try {
      const res = await api.login("demo@twiggy.in", "TwiggyDemo2026!");
      onAuth(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Demo login failed. Ensure DB is seeded.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-gradient-to-br from-orange-50 via-stone-50 to-amber-50">
      <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-2.5 mb-2">
          <div className="h-9 w-9 rounded-xl bg-twiggy-600 text-white flex items-center justify-center">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-stone-900">Twiggy Genie</h1>
            <p className="text-xs text-stone-500">Safe AI food ordering over MCP</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleDemoLogin()}
          disabled={loading}
          className="mt-4 w-full rounded-xl bg-twiggy-600 hover:bg-twiggy-700 text-white font-medium py-2.5 text-sm transition disabled:opacity-50"
        >
          One-Click Demo User (Bengaluru · Veg · No Peanut)
        </button>

        <div className="my-4 flex items-center gap-2 text-xs text-stone-400">
          <div className="h-px flex-1 bg-stone-200" />
          OR
          <div className="h-px flex-1 bg-stone-200" />
        </div>

        <div className="grid grid-cols-2 gap-1 rounded-lg bg-stone-100 p-1 mb-4 text-sm">
          <button
            type="button"
            onClick={() => switchMode("login")}
            className={`rounded-md py-1.5 font-medium ${mode === "login" ? "bg-white shadow-sm text-stone-900" : "text-stone-500"}`}
          >
            Log In
          </button>
          <button
            type="button"
            onClick={() => switchMode("signup")}
            className={`rounded-md py-1.5 font-medium ${mode === "signup" ? "bg-white shadow-sm text-stone-900" : "text-stone-500"}`}
          >
            Sign Up
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 text-sm">
          {mode === "signup" && (
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Full name"
              className="w-full rounded-lg border border-stone-300 px-3 py-2 focus:border-twiggy-500 focus:outline-none"
            />
          )}
          <input
            required
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email address"
            className="w-full rounded-lg border border-stone-300 px-3 py-2 focus:border-twiggy-500 focus:outline-none"
          />
          <input
            required
            type="password"
            minLength={mode === "signup" ? 6 : 1}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            className="w-full rounded-lg border border-stone-300 px-3 py-2 focus:border-twiggy-500 focus:outline-none"
          />

          {mode === "signup" && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={city}
                  onChange={(e) => setCity(e.target.value as City)}
                  className="rounded-lg border border-stone-300 px-2.5 py-2 bg-white"
                >
                  {CITIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <select
                  value={diet}
                  onChange={(e) => setDiet(e.target.value as Diet)}
                  className="rounded-lg border border-stone-300 px-2.5 py-2 bg-white"
                >
                  {DIETS.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Delivery address (optional)"
                className="w-full rounded-lg border border-stone-300 px-3 py-2"
              />
              <div>
                <div className="text-xs text-stone-500 mb-1">Allergens to strictly block</div>
                <div className="flex flex-wrap gap-1.5">
                  {ALLERGENS.map((a) => (
                    <button
                      type="button"
                      key={a}
                      onClick={() => toggleAllergen(a)}
                      className={`rounded-full px-2.5 py-0.5 text-xs border transition ${
                        allergens.includes(a)
                          ? "bg-rose-50 border-rose-300 text-rose-700 font-medium"
                          : "bg-white border-stone-200 text-stone-600"
                      }`}
                    >
                      {a}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between text-xs text-stone-600">
                <span>Default budget (₹)</span>
                <input
                  type="number"
                  min={50}
                  max={50000}
                  value={Number.isFinite(budget) ? budget : ""}
                  onChange={(e) => setBudget(e.target.value === "" ? NaN : Number(e.target.value))}
                  className="w-24 rounded-lg border border-stone-300 px-2 py-1 text-right"
                />
              </div>
            </>
          )}

          {error && <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">{error}</div>}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-stone-900 hover:bg-stone-800 text-white font-medium py-2.5 transition disabled:opacity-50"
          >
            {loading ? "Please wait..." : mode === "login" ? "Log In" : "Create Account"}
          </button>
        </form>
      </div>
    </div>
  );
}
