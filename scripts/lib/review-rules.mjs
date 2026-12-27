// What a reviewer sign-in must be (scripts/review-setup.mjs, scripts/review-signin-secrets.mjs). Each answers what is
// wrong, or '' when the value will do.
export const passwordRule = (v) => (v.length >= 12 && /[A-Z]/.test(v) && /[0-9]/.test(v) ? '' : 'at least 12 characters with an uppercase letter and a digit');
export const pinRule = (v) => (/^\d{6}$/.test(v) && !/^(\d)\1{5}$/.test(v) && !'0123456789'.includes(v) && !'9876543210'.includes(v)
  ? '' : '6 digits that are not all the same or a simple run');
