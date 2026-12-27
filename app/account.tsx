"use client";
import { useState } from "react";

export type Profile = { city: string; diet: string; allergens: string[]; budget: number; address: string };

export default function Account({ profile, onDone }: { profile: Profile | null; onDone: () => void }) {
  const [signup, setSignup] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const next = { city: f.city, diet: f.diet, address: f.address, budget: Number(f.budget), allergens: (f.allergens ?? "").split(",").map((s) => s.trim()).filter(Boolean) };
    const res = profile
      ? await fetch("/api/profile", { method: "PUT", body: JSON.stringify(next) })
      : await fetch("/api/auth", { method: "POST", body: JSON.stringify({ action: signup ? "signup" : "login", email: f.email, password: f.password, ...(signup && { profile: next }) }) });
    if (res.ok) onDone();
    else setMessage((await res.json().catch(() => ({}))).error ?? "Something went wrong");
  }

  return (
    <main>
      <h1>Twiggy Genie</h1>
      <form className="form" onSubmit={submit}>
        {!profile && (
          <>
            <input name="email" type="email" placeholder="Email" required />
            <input name="password" type="password" placeholder="Password (8+ characters)" minLength={8} required />
          </>
        )}
        {(profile || signup) && (
          <>
            <input name="address" placeholder="Delivery address" defaultValue={profile?.address} />
            <select name="city" defaultValue={profile?.city ?? "Chennai"}>
              {["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"].map((c) => <option key={c}>{c}</option>)}
            </select>
            <select name="diet" defaultValue={profile?.diet ?? "veg"}>
              {["veg", "jain", "eggetarian", "nonveg"].map((d) => <option key={d}>{d}</option>)}
            </select>
            <input name="allergens" placeholder="Allergens, comma separated" defaultValue={profile?.allergens.join(", ")} />
            <input name="budget" type="number" min={1} placeholder="Default budget ₹" defaultValue={profile?.budget ?? 500} required />
          </>
        )}
        <button>{profile ? "Save" : signup ? "Sign up" : "Log in"}</button>
        {!profile && <a href="#" onClick={(e) => { e.preventDefault(); setSignup(!signup); }}>{signup ? "I have an account" : "Create an account"}</a>}
        {message && <p role="alert">{message}</p>}
      </form>
    </main>
  );
}
