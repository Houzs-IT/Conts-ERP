export const STAY_SQL = `r.state NOT IN ('cancelled','no_show','inquiry','pending') AND r.channel NOT IN ('maintenance_block','owner_stay')`;
