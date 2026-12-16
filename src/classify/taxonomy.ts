import { z } from "zod";

function vocab<const V extends readonly [string, ...string[]]>(descriptions: { [K in V[number]]: string }) {
  const values = Object.keys(descriptions) as unknown as V;
  return { values, descriptions, schema: z.enum(values) };
}

export const TAXONOMY = {
  hook_pattern: vocab<
    readonly [
      "number_first", "contrarian", "question", "how_to", "mistake", "story",
      "before_after", "list", "curiosity_gap", "callout_audience", "stop_doing", "known_reference",
      "friend_question", "other",
    ]
  >({
    number_first: "Opens with a specific number or statistic.",
    contrarian: "Challenges a common belief or says the opposite of what people expect.",
    question: "Opens with a direct question to the viewer.",
    how_to: "Promises a concrete method, as in 'how to X'.",
    mistake: "Points at a mistake the viewer is probably making.",
    story: "Opens with a personal or narrative moment.",
    before_after: "Contrasts a before state with an after state.",
    list: "Announces a list of items, tools or tips.",
    curiosity_gap: "Withholds a key detail to make the viewer keep watching.",
    callout_audience: "Addresses a specific audience directly, as in 'if you are a X'.",
    stop_doing: "Opens with 'stop doing X' (or 'deja de X') and a concrete consequence of keeping on doing it.",
    known_reference:
      "Opens with a reference everybody knows (a famous person, brand or movie), then promises the viewer can have the same thing.",
    friend_question: "Opens with the question the viewer would ask, voiced by someone else (a friend, a client, a colleague).",
    other: "None of the above fits.",
  }),
  format: vocab<
    readonly [
      "talking_head", "screen_recording", "tutorial_steps", "carousel_educational",
      "carousel_story", "b_roll_voiceover", "reaction", "meme", "other",
    ]
  >({
    talking_head: "A person speaking to camera.",
    screen_recording: "Screen capture of software with narration or text.",
    tutorial_steps: "Step-by-step walkthrough, numbered or sequential.",
    carousel_educational: "Image carousel that teaches something.",
    carousel_story: "Image carousel that tells a story.",
    b_roll_voiceover: "Footage or visuals over a voiceover.",
    reaction: "Reacts to another piece of content or news.",
    meme: "Humor or meme template with little informational content.",
    other: "None of the above fits.",
  }),
  angle: vocab<
    readonly [
      "tool_demo", "case_study", "opinion", "news", "tutorial",
      "behind_the_scenes", "myth_busting", "results_proof", "other",
    ]
  >({
    tool_demo: "Shows a tool or product in action.",
    case_study: "Walks through a real project or client example.",
    opinion: "Shares a personal take or prediction.",
    news: "Reports a recent launch, update or event.",
    tutorial: "Teaches how to do something.",
    behind_the_scenes: "Shows how the creator works or builds.",
    myth_busting: "Debunks a widespread misconception.",
    results_proof: "Shows numbers, screenshots or outcomes as proof.",
    other: "None of the above fits.",
  }),
  cta_type: vocab<
    readonly ["comment_keyword", "follow", "link_in_bio", "save_share", "dm", "none", "other"]
  >({
    comment_keyword: "Asks viewers to comment a keyword to receive something.",
    follow: "Asks viewers to follow the account.",
    link_in_bio: "Sends viewers to the link in bio.",
    save_share: "Asks viewers to save or share the post.",
    dm: "Asks viewers to send a direct message.",
    none: "There is no call to action.",
    other: "A call to action that is none of the above.",
  }),
} as const;

export const HookPattern = TAXONOMY.hook_pattern.schema;
export const Format = TAXONOMY.format.schema;
export const Angle = TAXONOMY.angle.schema;
export const CtaType = TAXONOMY.cta_type.schema;

export const LabelsSchema = z.object({
  hook_pattern: HookPattern,
  format: Format,
  angle: Angle,
  cta_type: CtaType,
});
export type Labels = z.infer<typeof LabelsSchema>;
