/* App settings.
 * paidMode false = free test version: everything unlocked.
 * paidMode true  = store version: everything free for trialDays, then Repeat & Hold need the one-time unlock.
 * Tip for testing: open the app with #paid-preview at the end of the address to see the locked screen. */
window.APP_CONFIG = {
  version: '0.9 (free test)',
  webVersion: 0,          // build number, filled in automatically by the GitHub build
  updateRepo: 'mikelincolnford-art/quran-memorizer-', // where over-the-air updates are published
  paidMode: false,
  trialDays: 30,
  price: '$5'
};
