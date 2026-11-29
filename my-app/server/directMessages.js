import { pool } from './db.js';

export function registerDirectMessageRoutes(app) {
  app.get('/api/dms/user', async (req, res) => {
    const userId = req.session?.userId;

    if (userId == null) {
      return res.status(401).json({ error: 'Not signed in.' });
    }

    const username = typeof req.query.username === 'string'
      ? req.query.username.trim()
      : '';

    if (username.length === 0 || username.length > 30) {
      return res.status(400).json({
        error: 'Enter a username between 1 and 30 characters.',
      });
    }

    try {
      const profileResult = await pool.query(
        `SELECT username
         FROM users
         WHERE user_id = $1`,
        [userId],
      );

      if (profileResult.rows.length === 0) {
        req.session = null;

        return res.status(401).json({
          error: 'Not signed in.',
        });
      }

      if (profileResult.rows[0].username === null) {
        return res.status(403).json({
          error: 'Choose your nickname before starting a DM.',
        });
      }

      const result = await pool.query(
        `SELECT user_id, username, avatar_url AS avatar
         FROM users
         WHERE lower(username) = lower($1)
           AND user_id <> $2`,
        [username, userId],
      );

      if (result.rows.length === 0) {
        return res.status(404).json({
          error: 'No other user found with that username.',
        });
      }

      return res.json(result.rows[0]);
    } catch (error) {
      console.error('Could not find DM user:', error.message);

      return res.status(500).json({
        error: 'Could not look up that user.',
      });
    }
  });
}