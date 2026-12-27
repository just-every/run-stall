/** Whether agents are paused: for this shop on its Agents page, or for the whole company in its Business. */
export const agentsPaused = async (db: D1Database): Promise<boolean> =>
 !!await db.prepare("SELECT 1 FROM agent_door_state WHERE id=1 AND (local_paused=1 OR json_extract(envelope,'$.paused')=1)").first()
