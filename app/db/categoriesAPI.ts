import db from './database';

export interface Category {
  id: number;
  name: string;
  icon: string; // Ionicons name
  created_at: string;
}

export function getAll(): Category[] {
  return db.getAllSync<Category>(
    `SELECT * FROM categories
    ORDER BY name`
  );
}

export function create(name: string, icon = 'pricetag'): number {
  return db.runSync(
    `INSERT INTO categories (name, icon)
    VALUES(?, ?)`,
    [
      name.trim(),
      icon
    ]
  ).lastInsertRowId;
}

export function update(id: number, name: string, icon: string): void {
  db.runSync(
    `UPDATE categories
    SET name = ?, icon = ?
    WHERE id = ?`,
    [
      name.trim(),
      icon,
      id
    ]
  );
}

// transactions in this category keep their row; their category_id becomes NULL
export function remove(id: number): void {
  db.runSync(
    `DELETE FROM categories
    WHERE id = ?`,
    [id]
  );
}
