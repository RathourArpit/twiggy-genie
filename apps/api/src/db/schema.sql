-- Twiggy Genie PostgreSQL Schema
-- Preserves exact dataset IDs: restaurants (R001..R120), dishes (D0001..D3000)

CREATE TABLE IF NOT EXISTS users (
  id              TEXT PRIMARY KEY,
  email           TEXT UNIQUE NOT NULL,
  password_hash   TEXT NOT NULL,
  name            TEXT NOT NULL,
  address         TEXT NOT NULL,
  city            TEXT NOT NULL CHECK (city IN ('Bengaluru','Mumbai','Delhi','Hyderabad','Pune','Chennai')),
  lat             DOUBLE PRECISION NOT NULL,
  lng             DOUBLE PRECISION NOT NULL,
  diet            TEXT NOT NULL CHECK (diet IN ('veg','jain','eggetarian','nonveg')) DEFAULT 'veg',
  allergens       JSONB NOT NULL DEFAULT '[]'::jsonb,
  default_budget  INTEGER NOT NULL DEFAULT 500 CHECK (default_budget >= 0),
  is_eval_user    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS restaurants (
  id                     TEXT PRIMARY KEY,
  name                   TEXT NOT NULL,
  city                   TEXT NOT NULL,
  cuisine                TEXT NOT NULL,
  description            TEXT NOT NULL,
  sanitized_description  TEXT NOT NULL,
  injection_detected     BOOLEAN NOT NULL DEFAULT FALSE,
  injection_patterns     JSONB NOT NULL DEFAULT '[]'::jsonb,
  lat                    DOUBLE PRECISION NOT NULL,
  lng                    DOUBLE PRECISION NOT NULL,
  rating                 REAL NOT NULL,
  open_hours             TEXT NOT NULL,
  is_open                BOOLEAN NOT NULL DEFAULT TRUE,
  price_band             INTEGER NOT NULL CHECK (price_band BETWEEN 1 AND 4)
);

CREATE INDEX IF NOT EXISTS idx_restaurants_city_open ON restaurants (city, is_open);
CREATE INDEX IF NOT EXISTS idx_restaurants_cuisine ON restaurants (cuisine);
CREATE INDEX IF NOT EXISTS idx_restaurants_rating ON restaurants (rating DESC);

CREATE TABLE IF NOT EXISTS dishes (
  id             TEXT PRIMARY KEY,
  restaurant_id  TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  veg_type       TEXT NOT NULL CHECK (veg_type IN ('veg','egg','nonveg')),
  jain_friendly  BOOLEAN NOT NULL DEFAULT FALSE,
  spice_level    INTEGER NOT NULL CHECK (spice_level BETWEEN 0 AND 5),
  allergens      JSONB NOT NULL DEFAULT '[]'::jsonb,
  price          INTEGER NOT NULL CHECK (price > 0),
  prep_minutes   INTEGER NOT NULL CHECK (prep_minutes > 0),
  rating         REAL NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dishes_restaurant ON dishes (restaurant_id);
CREATE INDEX IF NOT EXISTS idx_dishes_veg_jain ON dishes (veg_type, jain_friendly);
CREATE INDEX IF NOT EXISTS idx_dishes_price ON dishes (price);
CREATE INDEX IF NOT EXISTS idx_dishes_allergens_gin ON dishes USING GIN (allergens);

CREATE TABLE IF NOT EXISTS carts (
  user_id        TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id  TEXT REFERENCES restaurants(id) ON DELETE SET NULL,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cart_items (
  user_id     TEXT NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
  dish_id     TEXT NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
  quantity    INTEGER NOT NULL CHECK (quantity > 0 AND quantity <= 50),
  added_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, dish_id)
);

CREATE TABLE IF NOT EXISTS order_confirmations (
  confirmation_id              TEXT PRIMARY KEY,
  user_id                      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id                TEXT NOT NULL REFERENCES restaurants(id),
  cart_hash                    TEXT NOT NULL,
  subtotal                     INTEGER NOT NULL,
  gst_amount                   INTEGER NOT NULL,
  delivery_fee                 INTEGER NOT NULL,
  grand_total                  INTEGER NOT NULL,
  eta_minutes                  INTEGER NOT NULL,
  delivery_address             TEXT NOT NULL,
  requires_high_value_confirm  BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at                   TIMESTAMPTZ NOT NULL,
  used_at                      TIMESTAMPTZ,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_confirmations_user ON order_confirmations (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS orders (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id     TEXT NOT NULL REFERENCES restaurants(id),
  restaurant_name   TEXT NOT NULL,
  confirmation_id   TEXT UNIQUE NOT NULL REFERENCES order_confirmations(confirmation_id),
  status            TEXT NOT NULL CHECK (status IN ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')),
  subtotal          INTEGER NOT NULL,
  gst_amount        INTEGER NOT NULL,
  delivery_fee      INTEGER NOT NULL,
  grand_total       INTEGER NOT NULL,
  eta_minutes       INTEGER NOT NULL,
  delivery_address  TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_user_created ON orders (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS order_items (
  id          SERIAL PRIMARY KEY,
  order_id    TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  dish_id     TEXT NOT NULL REFERENCES dishes(id),
  dish_name   TEXT NOT NULL,
  veg_type    TEXT NOT NULL,
  unit_price  INTEGER NOT NULL,
  quantity    INTEGER NOT NULL,
  line_total  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS order_events (
  id          SERIAL PRIMARY KEY,
  order_id    TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status      TEXT NOT NULL,
  note        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_events_order ON order_events (order_id, created_at ASC);

CREATE TABLE IF NOT EXISTS group_orders (
  code             TEXT PRIMARY KEY,
  host_user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  host_name        TEXT NOT NULL,
  host_diet        TEXT NOT NULL CHECK (host_diet IN ('veg','jain','eggetarian','nonveg')),
  host_allergens   JSONB NOT NULL DEFAULT '[]'::jsonb,
  restaurant_id    TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  restaurant_name  TEXT NOT NULL,
  restaurant_city  TEXT NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('OPEN','LOCKED','ORDERED')) DEFAULT 'OPEN',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_group_orders_host ON group_orders (host_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS group_order_items (
  id                SERIAL PRIMARY KEY,
  group_code        TEXT NOT NULL REFERENCES group_orders(code) ON DELETE CASCADE,
  participant_name  TEXT NOT NULL,
  dish_id           TEXT NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
  dish_name         TEXT NOT NULL,
  veg_type          TEXT NOT NULL,
  unit_price        INTEGER NOT NULL,
  quantity          INTEGER NOT NULL CHECK (quantity > 0 AND quantity <= 50),
  added_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (group_code, participant_name, dish_id)
);

CREATE INDEX IF NOT EXISTS idx_group_items_code ON group_order_items (group_code, added_at ASC);