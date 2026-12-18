/**
 * Centralized response messages for various app interactions.
 */
export const RESPONSES = {
  SURVEY_SUCCESS: "Survey Completed! P250 added to your balance.",
  SURVEY_SCREENOUT: "You were screened out of this survey. Better luck next time!",
  SURVEY_QUOTAFULL: "This survey has reached its quota. We will find you another one!",
  SURVEY_CLOSED: "Survey session closed. No rewards were earned.",
  INCENTIVE_CLAIMED: (amount: number, exp: number) => `Incentive Claimed! P${amount} and ${exp}XP added to your account.`,
  REFERRAL_COPIED: "Referral code copied to clipboard!",
  ARENA_COMING_SOON: "Arena Core is ready — this skill game engine launches in the next phase!",
};
