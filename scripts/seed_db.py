"""Fast idempotent seeder for Twiggy Genie Neon/PostgreSQL database.

Uses batched PostgreSQL INSERT ... ON CONFLICT DO UPDATE so seeding 120 restaurants
and 3,000 dishes finishes in a few seconds even over a remote connection.
Preserves supplied IDs (R001..R120, D0001..D3000) required by automated tests.
"""

import json
import sys
from pathlib import Path
from sqlalchemy.dialects.postgresql import insert as pg_insert

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.database.session import Base, SessionLocal, engine  # noqa: E402
from app.models.entities import Dish, Restaurant  # noqa: E402


def seed() -> None:
    print("Ensuring tables exist in PostgreSQL...", flush=True)
    Base.metadata.create_all(bind=engine)

    data_dir = ROOT / "twiggy_genie_v1"
    restaurants_data = json.loads((data_dir / "restaurants.json").read_text(encoding="utf-8"))
    dishes_data = json.loads((data_dir / "dishes.json").read_text(encoding="utf-8"))

    db = SessionLocal()
    try:
        r_rows = [
            {
                "id": r["id"],
                "name": r["name"],
                "city": r["city"],
                "cuisine": r["cuisine"],
                "description": r["description"],
                "lat": float(r["lat"]),
                "lng": float(r["lng"]),
                "rating": float(r["rating"]),
                "open_hours": r["open_hours"],
                "is_open": bool(r["is_open"]),
                "price_band": int(r["price_band"]),
            }
            for r in restaurants_data
        ]
        r_stmt = pg_insert(Restaurant).values(r_rows)
        r_stmt = r_stmt.on_conflict_do_update(
            index_elements=["id"],
            set_={
                col: getattr(r_stmt.excluded, col)
                for col in r_rows[0]
                if col != "id"
            },
        )
        db.execute(r_stmt)
        db.commit()
        print(f"Upserted {len(r_rows)} restaurants.", flush=True)

        d_rows = [
            {
                "id": d["id"],
                "restaurant_id": d["restaurant_id"],
                "name": d["name"],
                "veg_type": d["veg_type"],
                "jain_friendly": bool(d["jain_friendly"]),
                "spice_level": int(d["spice_level"]),
                "allergens": list(d.get("allergens") or []),
                "price": int(d["price"]),
                "prep_minutes": int(d["prep_minutes"]),
                "rating": float(d["rating"]),
            }
            for d in dishes_data
        ]
        chunk_size = 500
        for i in range(0, len(d_rows), chunk_size):
            chunk = d_rows[i : i + chunk_size]
            d_stmt = pg_insert(Dish).values(chunk)
            d_stmt = d_stmt.on_conflict_do_update(
                index_elements=["id"],
                set_={
                    col: getattr(d_stmt.excluded, col)
                    for col in chunk[0]
                    if col != "id"
                },
            )
            db.execute(d_stmt)
            db.commit()
            print(f"Upserted dishes {i + 1}..{i + len(chunk)}.", flush=True)

        print(
            f"DB Totals -> restaurants={db.query(Restaurant).count()}, dishes={db.query(Dish).count()}",
            flush=True,
        )
    finally:
        db.close()


if __name__ == "__main__":
    seed()
