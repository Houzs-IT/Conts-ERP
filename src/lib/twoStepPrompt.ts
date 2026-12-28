const KEY = 'tc_two_step_prompt';
export const twoStepPrompt = {
  raise: () => { try { sessionStorage.setItem(KEY, '1'); } catch { /* private window: no prompt, sign-in still works */ } },
  raised: () => { try { return sessionStorage.getItem(KEY) === '1'; } catch { return false; } },
  lower: () => { try { sessionStorage.removeItem(KEY); } catch { /* nothing to lower */ } },
};
