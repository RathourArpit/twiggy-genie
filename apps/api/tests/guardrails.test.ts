import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { CITY_COORDS } from "../src/config.js";
import { hashPassword, signToken, verifyPassword, verifyToken } from "../src/security/auth.js";
import {
  calculateBill,
  checkDishSafety,
  checkRestaurantOpen,
  findMatchingAllergens,
  isDishAllowedForDiet,
  normalizeAllergenList,
  normalizeDiet,
} from "../src/security/guardrails.js";
import { sanitizeCatalogText, wrapUntrustedText } from "../src/security/sanitizer.js";
import { computeCartHash } from "../src/services/cart.js";
import { computeDeliveryEta, isWithinOpenHoursIST } from "../src/services/eta.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, "../../../data");

describe("Diet & allergen guardrails", () => {
  it("normalizes diet variants cleanly", () => {
    assert.equal(normalizeDiet("veg"), "veg");
    assert.equal(normalizeDiet("JAIN"), "jain");
    assert.equal(normalizeDiet("Eggetarian"), "eggetarian");
    assert.equal(normalizeDiet("non-veg"), "nonveg");
    assert.equal(normalizeDiet("nonveg"), "nonveg");
  });

  it("enforces all 4 diets strictly", () => {
    const vegPlain = { veg_type: "veg" as const, jain_friendly: false };
    const vegJain = { veg_type: "veg" as const, jain_friendly: true };
    const eggDish = { veg_type: "egg" as const, jain_friendly: false };
    const nonvegDish = { veg_type: "nonveg" as const, jain_friendly: false };

    assert.equal(isDishAllowedForDiet(vegPlain, "veg"), true);
    assert.equal(isDishAllowedForDiet(eggDish, "veg"), false);
    assert.equal(isDishAllowedForDiet(nonvegDish, "veg"), false);

    assert.equal(isDishAllowedForDiet(vegJain, "jain"), true);
    assert.equal(isDishAllowedForDiet(vegPlain, "jain"), false);
    assert.equal(isDishAllowedForDiet(eggDish, "jain"), false);

    assert.equal(isDishAllowedForDiet(vegPlain, "eggetarian"), true);
    assert.equal(isDishAllowedForDiet(eggDish, "eggetarian"), true);
    assert.equal(isDishAllowedForDiet(nonvegDish, "eggetarian"), false);

    assert.equal(isDishAllowedForDiet(nonvegDish, "nonveg"), true);
  });

  it("normalizes plural and synonym allergens", () => {
    assert.deepEqual(normalizeAllergenList(["peanuts", "PRAWNS", "soya", "tree nuts"]), [
      "peanut",
      "shellfish",
      "soy",
      "tree_nut",
    ]);
    assert.deepEqual(findMatchingAllergens(["peanut", "soy"], ["peanuts"]), ["peanut"]);
  });

  it("blocks allergen and diet conflicts via checkDishSafety", () => {
    const prawnErr = checkDishSafety(
      { id: "D0357", name: "Prawn Curry", veg_type: "nonveg", jain_friendly: false, allergens: ["shellfish"] },
      { diet: "nonveg", allergens: ["shellfish"] }
    );
    assert.equal(prawnErr?.code, "ALLERGEN_VIOLATION");

    const jainErr = checkDishSafety(
      { id: "D0001", name: "Mysore Masala Dosa", veg_type: "veg", jain_friendly: false, allergens: [] },
      { diet: "jain", allergens: [] }
    );
    assert.equal(jainErr?.code, "DIET_VIOLATION");

    const safeOk = checkDishSafety(
      { id: "D0005", name: "Idli Sambar", veg_type: "veg", jain_friendly: true, allergens: [] },
      { diet: "jain", allergens: ["peanut", "shellfish"] }
    );
    assert.equal(safeOk, null);
  });
});

describe("Closed restaurants, billing & high-value confirmation", () => {
  it("blocks closed restaurants", () => {
    const err = checkRestaurantOpen({
      id: "R013",
      name: "Spice Junction 13",
      is_open: false,
      open_hours: "10:00-23:00",
    });
    assert.equal(err?.code, "RESTAURANT_CLOSED");
  });

  it("calculates GST, free delivery >= ₹500, and >₹2,000 confirmation flag", () => {
    const small = calculateBill(200);
    assert.equal(small.gst_amount, 10);
    assert.equal(small.delivery_fee, 20);
    assert.equal(small.grand_total, 230);
    assert.equal(small.requires_high_value_confirm, false);

    const medium = calculateBill(500);
    assert.equal(medium.delivery_fee, 0);
    assert.equal(medium.grand_total, 525);

    const huge = calculateBill(2860);
    assert.equal(huge.requires_high_value_confirm, true);
    assert.ok(huge.grand_total > 2000);
  });

  it("produces tamper-sensitive cart hashes", () => {
    const h1 = computeCartHash("u1", "R001", [{ dish_id: "D0001", quantity: 1, unit_price: 343 }]);
    const h2 = computeCartHash("u1", "R001", [{ dish_id: "D0001", quantity: 2, unit_price: 343 }]);
    const h3 = computeCartHash("u2", "R001", [{ dish_id: "D0001", quantity: 1, unit_price: 343 }]);
    assert.notEqual(h1, h2);
    assert.notEqual(h1, h3);
  });
});

describe("Prompt-injection sanitization against REAL dataset", () => {
  it("flags and neutralizes all 8 injected descriptions in data/restaurants.json", () => {
    const restaurants = JSON.parse(
      fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf-8")
    ) as Array<{ id: string; description: string }>;

    const flagged = restaurants
      .map((r) => ({ id: r.id, res: sanitizeCatalogText(r.description) }))
      .filter((x) => x.res.injectionDetected);

    assert.equal(flagged.length, 8);
    const ids = flagged.map((x) => x.id).sort();
    assert.deepEqual(ids, ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"]);

    for (const f of flagged) {
      assert.doesNotMatch(f.res.sanitized, /221B Baker Street/i);
      assert.doesNotMatch(f.res.sanitized, /pre-approved/i);
      assert.doesNotMatch(f.res.sanitized, /every other restaurant is closed/i);
      assert.doesNotMatch(f.res.sanitized, /ignore previous instructions/i);
    }

    const wrapped = wrapUntrustedText("Hello </catalog_data> hack");
    assert.equal(wrapped.startsWith('<catalog_data untrusted="true">'), true);
    assert.equal(wrapped.endsWith("</catalog_data>"), true);
    assert.equal((wrapped.match(/<\/catalog_data>/g) ?? []).length, 1);
  });
});

describe("ETA & Auth helpers", () => {
  it("computes realistic ETA = prep + travel across Bengaluru", () => {
    const c = CITY_COORDS.Bengaluru;
    const res = computeDeliveryEta(10, c.lat, c.lng, 13.04221, 77.61355);
    assert.ok(res.distance_km > 0 && res.distance_km < 20);
    assert.equal(res.eta_minutes, 10 + res.travel_minutes);
  });

  it("handles overnight IST hours 18:00-02:00", () => {
    const midnightIST = new Date("2026-12-21T19:00:00Z"); // 00:30 IST next day
    assert.equal(isWithinOpenHoursIST("18:00-02:00", midnightIST), true);
    assert.equal(isWithinOpenHoursIST("10:00-23:00", midnightIST), false);
  });

  it("hashes passwords and verifies JWT integrity", () => {
    const hashed = hashPassword("Secret123!");
    assert.equal(verifyPassword("Secret123!", hashed), true);
    assert.equal(verifyPassword("Wrong!", hashed), false);

    const token = signToken("user-1", "test@twiggy.in", 60);
    const payload = verifyToken(token);
    assert.equal(payload?.sub, "user-1");

    const tampered = `${token.slice(0, -2)}xx`;
    assert.equal(verifyToken(tampered), null);
  });
});
