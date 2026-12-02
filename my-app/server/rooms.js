import { pool } from './db.js';

export function registerRoomRoutes(app) {
  app.get('/api/rooms', async (req, res) => {
    const userId = req.session?.userId;

    if (!userId) {
      return res.status(401).json({ error: 'Sign in required.' });
    }

    try {
      const result = await pool.query(
        `
          SELECT
            r.room_id,
            r.type,
            CASE
              WHEN r.type = 'dm' THEN peer.username
              ELSE r.name
            END AS name,
            peer.avatar_url AS avatar
          FROM memberships AS mine
          JOIN rooms AS r ON r.room_id = mine.room_id
          LEFT JOIN LATERAL (
            SELECT u.username, u.avatar_url
            FROM memberships AS other
            JOIN users AS u ON u.user_id = other.user_id
            WHERE other.room_id = r.room_id
              AND other.user_id <> mine.user_id
              AND other.membership_active = TRUE
            ORDER BY other.membership_id
            LIMIT 1
          ) AS peer ON r.type = 'dm'
          WHERE mine.user_id = $1
            AND mine.membership_active = TRUE
          ORDER BY r.created_at, r.room_id
        `,
        [userId],
      );

      res.json(result.rows);
    } catch (error) {
      console.error('Could not load rooms:', error);
      res.status(500).json({ error: 'Could not load rooms.' });
    }
  });
}