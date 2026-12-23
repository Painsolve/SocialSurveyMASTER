import crypto from 'node:crypto';
import { db } from './db.ts';

export type AlphaFeedbackQuestionType =
  | 'short_text'
  | 'long_text'
  | 'single_choice'
  | 'multi_choice'
  | 'rating'
  | 'scale'
  | 'yes_no';

export interface AlphaFeedbackQuestion {
  id: string;
  section?: string;
  sectionNote?: string;
  label: string;
  description?: string;
  type: AlphaFeedbackQuestionType;
  required?: boolean;
  placeholder?: string;
  options?: string[];
  min?: number;
  max?: number;
  minLabel?: string;
  maxLabel?: string;
  maxLength?: number;
}

export interface AlphaFeedbackFormDefinition {
  enabled: boolean;
  title: string;
  subtitle: string;
  intro: string;
  submitLabel: string;
  thankYouTitle: string;
  thankYouMessage: string;
  questions: AlphaFeedbackQuestion[];
}

export type AlphaFeedbackAnswerValue = string | string[] | number | boolean | null;

/**
 * TEMPORARY ALPHA FEEDBACK FORM DEFINITION
 * Single source of truth for both the signed-in full-screen popup and the Admin viewer/export.
 * Supported types:
 * - short_text, long_text
 * - single_choice, multi_choice (provide `options`)
 * - rating (default 1–5 stars), scale (custom `min`/`max` + optional `minLabel`/`maxLabel`)
 * - yes_no
 */
export const ALPHA_FEEDBACK_FORM: AlphaFeedbackFormDefinition = {
  enabled: true,
  title: 'Alpha Feedback',
  subtitle: 'One-Time Tester Survey',
  intro:
    'Thanks for helping test SocialSurveys during closed Alpha. Rate each area you used (1 = Poor, 5 = Excellent). Level-locked sections can be skipped if you haven’t reached them yet. Your responses auto-save as you go.',
  submitLabel: 'Submit Alpha Feedback',
  thankYouTitle: 'Feedback Received',
  thankYouMessage:
    'Thank you for sharing your thoughts during Alpha! Your one-time submission has been recorded.',
  questions: [
    // 1. Landing Page
    {
      id: 'landing_design',
      section: 'Landing Page',
      label: 'Landing Page — Design',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: true,
    },
    {
      id: 'landing_layout',
      section: 'Landing Page',
      label: 'Landing Page — Layout',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: true,
    },
    {
      id: 'landing_readability',
      section: 'Landing Page',
      label: 'Landing Page — Readability',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Hard to read',
      maxLabel: 'Very easy to read',
      required: true,
    },
    {
      id: 'landing_easy_to_understand',
      section: 'Landing Page',
      label: 'Landing Page — Easy to Understand',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Confusing',
      maxLabel: 'Very clear',
      required: true,
    },
    {
      id: 'landing_recommendations',
      section: 'Landing Page',
      label: 'Landing Page — Recommendations',
      type: 'long_text',
      placeholder: 'Anything you would change, improve, or clarify on the landing page...',
      required: false,
    },

    // 2. Account Creation & Sign-In/Out
    {
      id: 'account_auth_design',
      section: 'Account Creation & Sign-In/Out',
      label: 'Account Creation & Sign-In/Out — Design',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: true,
    },
    {
      id: 'account_auth_ease_of_use',
      section: 'Account Creation & Sign-In/Out',
      label: 'Account Creation & Sign-In/Out — Ease of Use',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Difficult',
      maxLabel: 'Very easy',
      required: true,
    },
    {
      id: 'account_auth_recommendations',
      section: 'Account Creation & Sign-In/Out',
      label: 'Account Creation & Sign-In/Out — Recommendations',
      type: 'long_text',
      placeholder: 'Any friction or ideas for signing up, signing in, or signing out...',
      required: false,
    },

    // 3. Onboarding Survey
    {
      id: 'onboarding_design',
      section: 'Onboarding Survey',
      label: 'Onboarding Survey — Design',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: true,
    },
    {
      id: 'onboarding_ease_of_use',
      section: 'Onboarding Survey',
      label: 'Onboarding Survey — Ease of Use',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Difficult',
      maxLabel: 'Very easy',
      required: true,
    },
    {
      id: 'onboarding_recommendations',
      section: 'Onboarding Survey',
      label: 'Onboarding Survey — Recommendations',
      type: 'long_text',
      placeholder: 'Any feedback on the onboarding survey flow or questions...',
      required: false,
    },

    // 4. Surveys — Listings
    {
      id: 'surveys_listings_design',
      section: 'Surveys — Listings',
      label: 'Surveys (Listings) — Design',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: true,
    },
    {
      id: 'surveys_listings_layout',
      section: 'Surveys — Listings',
      label: 'Surveys (Listings) — Layout',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: true,
    },
    {
      id: 'surveys_listings_easy_to_understand',
      section: 'Surveys — Listings',
      label: 'Surveys (Listings) — Easy to Understand',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Confusing',
      maxLabel: 'Very clear',
      required: true,
    },
    {
      id: 'surveys_listings_recommendations',
      section: 'Surveys — Listings',
      label: 'Surveys (Listings) — Recommendations',
      type: 'long_text',
      placeholder: 'Any feedback on how surveys are displayed or listed...',
      required: false,
    },

    // 5. Surveys — Completing a Survey
    {
      id: 'surveys_completing_design',
      section: 'Surveys — Completing a Survey',
      sectionNote: 'Skip if you haven’t taken a survey yet.',
      label: 'Surveys (Completing a Survey) — Design',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: false,
    },
    {
      id: 'surveys_completing_layout',
      section: 'Surveys — Completing a Survey',
      label: 'Surveys (Completing a Survey) — Layout',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: false,
    },
    {
      id: 'surveys_completing_ease_of_use',
      section: 'Surveys — Completing a Survey',
      label: 'Surveys (Completing a Survey) — Ease of Use',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Difficult',
      maxLabel: 'Very easy',
      required: false,
    },
    {
      id: 'surveys_completing_easy_to_understand',
      section: 'Surveys — Completing a Survey',
      label: 'Surveys (Completing a Survey) — Easy to Understand',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Confusing',
      maxLabel: 'Very clear',
      required: false,
    },
    {
      id: 'surveys_completing_recommendations',
      section: 'Surveys — Completing a Survey',
      label: 'Surveys (Completing a Survey) — Recommendations',
      type: 'long_text',
      placeholder: 'Any feedback on completing surveys...',
      required: false,
    },

    // 6. Arena — Main Page
    {
      id: 'arena_page_design',
      section: 'Arena — Main Page',
      sectionNote: 'Unlocks at Level 3 — skip if you haven’t reached it yet.',
      label: 'Arena (Main Page) — Design',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: false,
    },
    {
      id: 'arena_page_layout',
      section: 'Arena — Main Page',
      label: 'Arena (Main Page) — Layout',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: false,
    },
    {
      id: 'arena_page_ease_of_use',
      section: 'Arena — Main Page',
      label: 'Arena (Main Page) — Ease of Use',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Difficult',
      maxLabel: 'Very easy',
      required: false,
    },
    {
      id: 'arena_page_easy_to_understand',
      section: 'Arena — Main Page',
      label: 'Arena (Main Page) — Easy to Understand',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Confusing',
      maxLabel: 'Very clear',
      required: false,
    },
    {
      id: 'arena_page_recommendations',
      section: 'Arena — Main Page',
      label: 'Arena (Main Page) — Recommendations',
      type: 'long_text',
      placeholder: 'Any feedback on the Arena page...',
      required: false,
    },

    // 7. Arena — Entry Pop-up
    {
      id: 'arena_modal_design',
      section: 'Arena — Entry Pop-up',
      sectionNote: 'Unlocks at Level 3 — skip if you haven’t opened it yet.',
      label: 'Arena (Entry Pop-up) — Design',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: false,
    },
    {
      id: 'arena_modal_layout',
      section: 'Arena — Entry Pop-up',
      label: 'Arena (Entry Pop-up) — Layout',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: false,
    },
    {
      id: 'arena_modal_ease_of_use',
      section: 'Arena — Entry Pop-up',
      label: 'Arena (Entry Pop-up) — Ease of Use',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Difficult',
      maxLabel: 'Very easy',
      required: false,
    },
    {
      id: 'arena_modal_easy_to_understand',
      section: 'Arena — Entry Pop-up',
      label: 'Arena (Entry Pop-up) — Easy to Understand',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Confusing',
      maxLabel: 'Very clear',
      required: false,
    },
    {
      id: 'arena_modal_recommendations',
      section: 'Arena — Entry Pop-up',
      label: 'Arena (Entry Pop-up) — Recommendations',
      type: 'long_text',
      placeholder: 'Any feedback on the Arena entry pop-up, rules, or terms...',
      required: false,
    },

    // 8. Arena — Tile Blitz
    {
      id: 'arena_tile_blitz_design',
      section: 'Arena — Tile Blitz',
      sectionNote: 'Unlocks at Level 3 — skip if you haven’t played Tile Blitz yet.',
      label: 'Arena (Tile Blitz) — Design',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: false,
    },
    {
      id: 'arena_tile_blitz_layout',
      section: 'Arena — Tile Blitz',
      label: 'Arena (Tile Blitz) — Layout',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: false,
    },
    {
      id: 'arena_tile_blitz_ease_of_use',
      section: 'Arena — Tile Blitz',
      label: 'Arena (Tile Blitz) — Ease of Use',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Difficult',
      maxLabel: 'Very easy',
      required: false,
    },
    {
      id: 'arena_tile_blitz_easy_to_understand',
      section: 'Arena — Tile Blitz',
      label: 'Arena (Tile Blitz) — Easy to Understand',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Confusing',
      maxLabel: 'Very clear',
      required: false,
    },
    {
      id: 'arena_tile_blitz_solo',
      section: 'Arena — Tile Blitz',
      label: 'Arena (Tile Blitz) — Solo Mode',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: false,
    },
    {
      id: 'arena_tile_blitz_leaderboard',
      section: 'Arena — Tile Blitz',
      label: 'Arena (Tile Blitz) — Leaderboard',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: false,
    },
    {
      id: 'arena_tile_blitz_gameplay',
      section: 'Arena — Tile Blitz',
      label: 'Arena (Tile Blitz) — Gameplay',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: false,
    },
    {
      id: 'arena_tile_blitz_recommendations',
      section: 'Arena — Tile Blitz',
      label: 'Arena (Tile Blitz) — Recommendations',
      type: 'long_text',
      placeholder: 'Any feedback on Tile Blitz modes, gameplay, scoring, or leaderboard...',
      required: false,
    },

    // 9. Social — Earnings
    {
      id: 'social_earnings_design',
      section: 'Social — Earnings',
      sectionNote: 'Unlocks at Level 3 — skip if you haven’t reached it yet.',
      label: 'Social (Earnings) — Design',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: false,
    },
    {
      id: 'social_earnings_layout',
      section: 'Social — Earnings',
      label: 'Social (Earnings) — Layout',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: false,
    },
    {
      id: 'social_earnings_easy_to_understand',
      section: 'Social — Earnings',
      label: 'Social (Earnings) — Easy to Understand',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Confusing',
      maxLabel: 'Very clear',
      required: false,
    },
    {
      id: 'social_earnings_recommendations',
      section: 'Social — Earnings',
      label: 'Social (Earnings) — Recommendations',
      type: 'long_text',
      placeholder: 'Any feedback on the Social Earnings tab...',
      required: false,
    },

    // 10. Social — Arena
    {
      id: 'social_arena_design',
      section: 'Social — Arena',
      sectionNote: 'Unlocks at Level 3 — skip if you haven’t reached it yet.',
      label: 'Social (Arena) — Design',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: false,
    },
    {
      id: 'social_arena_layout',
      section: 'Social — Arena',
      label: 'Social (Arena) — Layout',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: false,
    },
    {
      id: 'social_arena_easy_to_understand',
      section: 'Social — Arena',
      label: 'Social (Arena) — Easy to Understand',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Confusing',
      maxLabel: 'Very clear',
      required: false,
    },
    {
      id: 'social_arena_recommendations',
      section: 'Social — Arena',
      label: 'Social (Arena) — Recommendations',
      type: 'long_text',
      placeholder: 'Any feedback on the Social Arena leaderboard...',
      required: false,
    },

    // 11. Perks
    {
      id: 'perks_design',
      section: 'Perks',
      sectionNote: 'Some perks unlock as you level up.',
      label: 'Perks — Design',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: true,
    },
    {
      id: 'perks_layout',
      section: 'Perks',
      label: 'Perks — Layout',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: true,
    },
    {
      id: 'perks_ease_of_use',
      section: 'Perks',
      label: 'Perks — Ease of Use',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Difficult',
      maxLabel: 'Very easy',
      required: true,
    },
    {
      id: 'perks_easy_to_understand',
      section: 'Perks',
      label: 'Perks — Easy to Understand',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Confusing',
      maxLabel: 'Very clear',
      required: true,
    },
    {
      id: 'perks_recommendations',
      section: 'Perks',
      label: 'Perks — Recommendations',
      type: 'long_text',
      placeholder: 'Any feedback on perks, missions, or level-locked rewards...',
      required: false,
    },

    // 12. Me — Account
    {
      id: 'me_account_design',
      section: 'Me — Account',
      label: 'Me (Account) — Design',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: true,
    },
    {
      id: 'me_account_layout',
      section: 'Me — Account',
      label: 'Me (Account) — Layout',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: true,
    },
    {
      id: 'me_account_easy_to_understand',
      section: 'Me — Account',
      label: 'Me (Account) — Easy to Understand',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Confusing',
      maxLabel: 'Very clear',
      required: true,
    },
    {
      id: 'me_account_ease_of_use',
      section: 'Me — Account',
      label: 'Me (Account) — Ease of Use',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Difficult',
      maxLabel: 'Very easy',
      required: true,
    },
    {
      id: 'me_account_recommendations',
      section: 'Me — Account',
      label: 'Me (Account) — Recommendations',
      type: 'long_text',
      placeholder: 'Any feedback on the Account page...',
      required: false,
    },

    // 13. Me — Profile
    {
      id: 'me_profile_design',
      section: 'Me — Profile',
      label: 'Me (Profile) — Design',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: true,
    },
    {
      id: 'me_profile_layout',
      section: 'Me — Profile',
      label: 'Me (Profile) — Layout',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: true,
    },
    {
      id: 'me_profile_easy_to_understand',
      section: 'Me — Profile',
      label: 'Me (Profile) — Easy to Understand',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Confusing',
      maxLabel: 'Very clear',
      required: true,
    },
    {
      id: 'me_profile_recommendations',
      section: 'Me — Profile',
      label: 'Me (Profile) — Recommendations',
      type: 'long_text',
      placeholder: 'Any feedback on the Profile page...',
      required: false,
    },

    // 14. Me — Level Rewards
    {
      id: 'me_level_rewards_design',
      section: 'Me — Level Rewards',
      label: 'Me (Level Rewards) — Design',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: true,
    },
    {
      id: 'me_level_rewards_layout',
      section: 'Me — Level Rewards',
      label: 'Me (Level Rewards) — Layout',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: true,
    },
    {
      id: 'me_level_rewards_ease_of_use',
      section: 'Me — Level Rewards',
      label: 'Me (Level Rewards) — Ease of Use',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Difficult',
      maxLabel: 'Very easy',
      required: true,
    },
    {
      id: 'me_level_rewards_easy_to_understand',
      section: 'Me — Level Rewards',
      label: 'Me (Level Rewards) — Easy to Understand',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Confusing',
      maxLabel: 'Very clear',
      required: true,
    },
    {
      id: 'me_level_rewards_recommendations',
      section: 'Me — Level Rewards',
      label: 'Me (Level Rewards) — Recommendations',
      type: 'long_text',
      placeholder: 'Any feedback on level rewards or claiming milestones...',
      required: false,
    },

    // 15. Me — Analytics
    {
      id: 'me_analytics_design',
      section: 'Me — Analytics',
      label: 'Me (Analytics) — Design',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: true,
    },
    {
      id: 'me_analytics_layout',
      section: 'Me — Analytics',
      label: 'Me (Analytics) — Layout',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: true,
    },
    {
      id: 'me_analytics_easy_to_understand',
      section: 'Me — Analytics',
      label: 'Me (Analytics) — Easy to Understand',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Confusing',
      maxLabel: 'Very clear',
      required: true,
    },
    {
      id: 'me_analytics_recommendations',
      section: 'Me — Analytics',
      label: 'Me (Analytics) — Recommendations',
      type: 'long_text',
      placeholder: 'Any feedback on the Analytics view...',
      required: false,
    },

    // 16. Overall App
    {
      id: 'overall_design',
      section: 'Overall App',
      label: 'Overall App — Design',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: true,
    },
    {
      id: 'overall_layout',
      section: 'Overall App',
      label: 'Overall App — Layout',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Poor',
      maxLabel: 'Excellent',
      required: true,
    },
    {
      id: 'overall_easy_to_understand',
      section: 'Overall App',
      label: 'Overall App — Easy to Understand',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Confusing',
      maxLabel: 'Very clear',
      required: true,
    },
    {
      id: 'overall_ease_of_use',
      section: 'Overall App',
      label: 'Overall App — Ease of Use',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Difficult',
      maxLabel: 'Very easy',
      required: true,
    },
    {
      id: 'overall_would_use',
      section: 'Overall App',
      label: 'Overall App — Would you use SocialSurveys regularly?',
      type: 'yes_no',
      required: true,
    },
    {
      id: 'overall_fun',
      section: 'Overall App',
      label: 'Overall App — How fun did you find the app?',
      type: 'rating',
      min: 1,
      max: 5,
      minLabel: 'Not fun',
      maxLabel: 'Very fun',
      required: true,
    },
    {
      id: 'overall_remove_or_add',
      section: 'Overall App',
      label: 'Overall App — Is there anything you would remove or add?',
      type: 'long_text',
      placeholder: 'Features to remove, add, or rethink...',
      required: false,
    },
    {
      id: 'overall_recommendations',
      section: 'Overall App',
      label: 'Overall App — Recommendations',
      type: 'long_text',
      placeholder: 'Any final thoughts or recommendations for the team...',
      required: false,
    },
  ],
};

export interface AlphaFeedbackSubmissionRow {
  id: string;
  platform_id: string;
  user_id: string;
  username: string;
  email: string;
  answers_json: string;
  questions_snapshot_json: string;
  app_version: string;
  created_at: string;
}

export interface AlphaFeedbackSubmissionRecord {
  id: string;
  platformId: string;
  userId: string;
  username: string;
  email: string;
  answers: Record<string, AlphaFeedbackAnswerValue>;
  questionsSnapshot: AlphaFeedbackQuestion[];
  appVersion: string;
  createdAt: string;
}

export class AlphaFeedbackError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function getPublicAlphaFeedbackForm(): AlphaFeedbackFormDefinition {
  return {
    ...ALPHA_FEEDBACK_FORM,
    questions: ALPHA_FEEDBACK_FORM.questions.map((q) => ({
      ...q,
      ...(q.options ? { options: [...q.options] } : {}),
    })),
  };
}

export async function getUserAlphaFeedbackStatus(platformId: string, userId: string): Promise<{
  form: AlphaFeedbackFormDefinition;
  submitted: boolean;
  submittedAt: string | null;
}> {
  const row = (await db
    .prepare(
      `SELECT created_at FROM alpha_feedback_submissions WHERE platform_id = ? AND user_id = ?`
    )
    .get(platformId, userId)) as { created_at: string } | undefined;

  return {
    form: getPublicAlphaFeedbackForm(),
    submitted: Boolean(row),
    submittedAt: row?.created_at ?? null,
  };
}

function normalizeAnswer(
  question: AlphaFeedbackQuestion,
  raw: unknown
): { value: AlphaFeedbackAnswerValue; error?: string } {
  const required = Boolean(question.required);

  if (question.type === 'short_text' || question.type === 'long_text') {
    const str = typeof raw === 'string' ? raw.trim() : '';
    const maxLen = question.maxLength ?? (question.type === 'short_text' ? 240 : 2000);
    if (!str) {
      return required
        ? { value: null, error: `"${question.label}" is required.` }
        : { value: null };
    }
    if (str.length > maxLen) {
      return {
        value: null,
        error: `"${question.label}" must be ${maxLen} characters or fewer.`,
      };
    }
    return { value: str };
  }

  if (question.type === 'single_choice') {
    const str = typeof raw === 'string' ? raw.trim() : '';
    if (!str) {
      return required
        ? { value: null, error: `Please select an option for "${question.label}".` }
        : { value: null };
    }
    const allowed = question.options ?? [];
    if (allowed.length > 0 && !allowed.includes(str)) {
      return { value: null, error: `Invalid option selected for "${question.label}".` };
    }
    return { value: str };
  }

  if (question.type === 'multi_choice') {
    const arr = Array.isArray(raw)
      ? Array.from(new Set(raw.map((v) => String(v ?? '').trim()).filter(Boolean)))
      : [];
    if (arr.length === 0) {
      return required
        ? { value: null, error: `Please select at least one option for "${question.label}".` }
        : { value: [] };
    }
    const allowed = question.options ?? [];
    if (allowed.length > 0 && arr.some((item) => !allowed.includes(item))) {
      return { value: null, error: `Invalid option selected for "${question.label}".` };
    }
    return { value: arr };
  }

  if (question.type === 'rating' || question.type === 'scale') {
    const min = question.min ?? (question.type === 'rating' ? 1 : 0);
    const max = question.max ?? (question.type === 'rating' ? 5 : 10);
    if (raw === null || raw === undefined || raw === '') {
      return required
        ? { value: null, error: `Please choose a value for "${question.label}".` }
        : { value: null };
    }
    const num = Number(raw);
    if (!Number.isInteger(num) || num < min || num > max) {
      return {
        value: null,
        error: `"${question.label}" must be a whole number between ${min} and ${max}.`,
      };
    }
    return { value: num };
  }

  if (question.type === 'yes_no') {
    if (raw === null || raw === undefined || raw === '') {
      return required
        ? { value: null, error: `Please answer Yes or No for "${question.label}".` }
        : { value: null };
    }
    if (raw === true || raw === 'yes' || raw === 'Yes') return { value: true };
    if (raw === false || raw === 'no' || raw === 'No') return { value: false };
    return { value: null, error: `Please answer Yes or No for "${question.label}".` };
  }

  return { value: null };
}

export async function submitAlphaFeedback(params: {
  platformId: string;
  userId: string;
  answers: Record<string, unknown>;
  appVersion?: string;
}): Promise<{ id: string; submittedAt: string }> {
  const { platformId, userId, answers, appVersion } = params;

  if (!ALPHA_FEEDBACK_FORM.enabled) {
    throw new AlphaFeedbackError(403, 'ALPHA_FEEDBACK_CLOSED', 'Alpha feedback is currently closed.');
  }

  if (ALPHA_FEEDBACK_FORM.questions.length === 0) {
    throw new AlphaFeedbackError(
      400,
      'ALPHA_FEEDBACK_NOT_READY',
      'Alpha feedback questions have not been published yet.'
    );
  }

  const existing = (await db
    .prepare(`SELECT id FROM alpha_feedback_submissions WHERE platform_id = ? AND user_id = ?`)
    .get(platformId, userId)) as { id: string } | undefined;

  if (existing) {
    throw new AlphaFeedbackError(
      409,
      'ALREADY_SUBMITTED',
      'You have already submitted your one-time alpha feedback.'
    );
  }

  const normalizedAnswers: Record<string, AlphaFeedbackAnswerValue> = {};
  for (const question of ALPHA_FEEDBACK_FORM.questions) {
    const result = normalizeAnswer(question, answers[question.id]);
    if (result.error) {
      throw new AlphaFeedbackError(400, 'INVALID_FEEDBACK_ANSWER', result.error);
    }
    normalizedAnswers[question.id] = result.value;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const cleanVersion = typeof appVersion === 'string' ? appVersion.trim().slice(0, 40) : '';

  try {
    await db
      .prepare(
        `
        INSERT INTO alpha_feedback_submissions (
          id, platform_id, user_id, answers_json, questions_snapshot_json, app_version, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `
      )
      .run(
        id,
        platformId,
        userId,
        JSON.stringify(normalizedAnswers),
        JSON.stringify(ALPHA_FEEDBACK_FORM.questions),
        cleanVersion,
        now
      );
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/unique|duplicate/i.test(msg)) {
      throw new AlphaFeedbackError(
        409,
        'ALREADY_SUBMITTED',
        'You have already submitted your one-time alpha feedback.'
      );
    }
    throw err;
  }

  return { id, submittedAt: now };
}

function safeParseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function listAdminAlphaFeedback(platformId: string): Promise<{
  form: AlphaFeedbackFormDefinition;
  submissions: AlphaFeedbackSubmissionRecord[];
  total: number;
}> {
  const rows = (await db
    .prepare(
      `
      SELECT s.id, s.platform_id, s.user_id, s.answers_json, s.questions_snapshot_json, s.app_version, s.created_at,
             COALESCE(u.username, 'deleted_user') AS username,
             COALESCE(u.email, '') AS email
      FROM alpha_feedback_submissions s
      LEFT JOIN platform_users u ON u.platform_id = s.platform_id AND u.id = s.user_id
      WHERE s.platform_id = ?
      ORDER BY s.created_at DESC
    `
    )
    .all(platformId)) as AlphaFeedbackSubmissionRow[];

  const submissions: AlphaFeedbackSubmissionRecord[] = rows.map((row) => ({
    id: row.id,
    platformId: row.platform_id,
    userId: row.user_id,
    username: row.username,
    email: row.email,
    answers: safeParseJson<Record<string, AlphaFeedbackAnswerValue>>(row.answers_json, {}),
    questionsSnapshot: safeParseJson<AlphaFeedbackQuestion[]>(row.questions_snapshot_json, []),
    appVersion: row.app_version || '',
    createdAt: row.created_at,
  }));

  return {
    form: getPublicAlphaFeedbackForm(),
    submissions,
    total: submissions.length,
  };
}

export async function deleteAdminAlphaFeedback(
  platformId: string,
  submissionId: string
): Promise<boolean> {
  const res = await db
    .prepare(`DELETE FROM alpha_feedback_submissions WHERE platform_id = ? AND id = ?`)
    .run(platformId, submissionId);
  return Number(res.changes ?? 0) > 0;
}
