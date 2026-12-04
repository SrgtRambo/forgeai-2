// Fixed eval briefs for the generation-quality harness: Northside Bike
// Works (the Studio test answers) plus five more small businesses, one
// per category the generator must handle. Every brief selects all pages
// and features, and its facts carry the hours, contact details and three
// quotes those features need — so a golden draft has no excuse for a
// missing section, and a real draft has no excuse for inventing one.
//
// The briefs are fictional test businesses (demoMode on); nothing here
// is a real person's contact detail.
import { QUALITY_MINIMUM } from "../../lib/quality-score";
import { deriveMustAvoid, emptyRequest, type WebsiteRequest } from "../../lib/website-request";
import type { SitePlan } from "../../lib/site-plan";
import { buildGoldenPlan, type GoldenContent } from "./golden";
import { northsidePlan, northsideRequest } from "../northside-plan-fixture";

export interface EvalBrief {
  id: string;
  label: string;
  request: WebsiteRequest;
  /** Minimum combined (draft + built) score a golden draft must clear. */
  minimum: number;
  golden: () => SitePlan;
}

const ALL_FEATURES = ["contact-form", "process", "gallery", "hours", "testimonials", "cta"];

function brief(over: Partial<WebsiteRequest>): WebsiteRequest {
  const features = ALL_FEATURES;
  return {
    ...emptyRequest(),
    features,
    pages: ["about", "services", "contact"],
    noPrices: true,
    mustAvoid: deriveMustAvoid(features, true),
    style: "clean",
    accent: "blue",
    layout: "multi",
    density: "spacious",
    demoMode: true,
    ...over,
  };
}

const taxi: EvalBrief = {
  id: "taxi",
  label: "Peak Ride Taxi — taxi and ride service",
  request: brief({
    name: "Peak Ride Taxi",
    industry: "Taxi and ride service",
    description: "Airport runs, town trips and hourly hire, booked by phone or online. Cars are cleaned between rides and drivers know the mountain roads.",
    audience: "People in Lyons who need a ride to the airport or across town",
    personality: ["Friendly", "Professional"],
    goal: "bookings",
    facts: "Open daily 5:00–23:00. Phone (303) 555-0182. Email rides@peakride.example. \"The driver was there in ten minutes, even in the snow.\" — Dana W., regular rider. \"Clean car, fair fare, on time.\" — Sam T., airport traveller. \"I book the night before and the car is always there.\" — Jo M., commuter.",
    mustInclude: "Explain how to book a ride.",
    accent: "blue",
  }),
  minimum: QUALITY_MINIMUM,
  golden: () => buildGoldenPlan(taxi.request, {
    tagline: "Airport runs and town trips",
    heroTitle: "A ride when you need one",
    heroBody: "Airport runs, town trips and hourly hire across Lyons, booked by phone or online.",
    heroCta: "Book a ride",
    heroQuery: "taxi cab on a town street",
    aboutTitle: "A small local cab firm",
    aboutBody: "Peak Ride started with one car and a phone number. Today a small team of local drivers covers Lyons and the airport road, every day of the week. Cars are cleaned between rides, and drivers know the mountain roads — including the airport road in winter, when the drive needs someone who has done it before.",
    servicesTitle: "Rides we run",
    servicesBody: "Every ride is booked by phone or through the form, with a confirmed pickup time.",
    services: [
      { title: "Airport runs", text: "Door to door to Denver airport, with room for bags and skis." },
      { title: "Town trips", text: "Rides across Lyons and nearby towns, day or night." },
      { title: "Hourly hire", text: "A car and driver by the hour for errands and appointments." },
    ],
    servicesPageTitle: "Rides and hire",
    servicesPageBody: "Book any of these by phone or through the form, with a confirmed pickup time. Airport runs leave room for bags and skis, and the school run is booked by the week.",
    servicesPageItems: [
      { title: "Airport runs", text: "Door to door to Denver airport, with room for bags and skis." },
      { title: "School run", text: "Morning and afternoon rides for school children, booked by the week." },
    ],
    processTitle: "How a booking works",
    process: [
      { title: "Book a ride", text: "Tell us where and when, by phone or through the form." },
      { title: "Meet your driver", text: "Your driver arrives a few minutes early and waits at the door." },
      { title: "Ride", text: "Pay in the car or online, and tell us how the trip went after." },
    ],
    galleryTitle: "On the road",
    galleryBody: "Recent rides around Lyons.",
    gallery: [
      { title: "Denver airport run", text: "Early morning pickup for a flight.", query: "taxi cab at airport pickup" },
      { title: "Mountain road", text: "A car on a mountain road at sunrise.", query: "taxi driving on mountain road" },
    ],
    portfolio: { title: "Airport pickup", text: "A regular airport run, bags loaded and ready.", query: "taxi with luggage at airport" },
    hours: [{ title: "Every day", text: "5:00–23:00" }],
    testimonials: [
      { name: "Dana W.", text: "The driver was there in ten minutes, even in the snow." },
      { name: "Sam T.", text: "Clean car, fair fare, on time." },
      { name: "Jo M.", text: "I book the night before and the car is always there." },
    ],
    faq: [
      { title: "Do I need to book ahead?", text: "Booking ahead holds a car for you, but you can also call for the next free car." },
      { title: "Do you take card payments?", text: "Yes, cards and cash are both welcome in the car." },
      { title: "Can I book for tomorrow morning?", text: "Yes — book the night before and the car is always there, even for an early flight." },
    ],
    ctaTitle: "Need a ride?",
    ctaBody: "Book a car and we will be there.",
    ctaLabel: "Book a ride",
    contactTitle: "Book a ride or ask a question",
    contactBody: "Email rides@peakride.example or call (303) 555-0182 — or send a message below. Tell us where you need to go and when, and we will confirm a pickup time. Book the night before for an early airport run — the car is always there, even in the snow — or call for the next free car. Cards and cash are both welcome in the car.",
  } as GoldenContent),
};

const bakery: EvalBrief = {
  id: "bakery",
  label: "Crumb & Craft Bakery — bakery",
  request: brief({
    name: "Crumb & Craft Bakery",
    industry: "Bakery",
    description: "Sourdough, pastries and celebration cakes, baked each morning in Lyons in small batches.",
    audience: "Neighbours and visitors who want fresh bread and cakes",
    personality: ["Friendly", "Warm"],
    goal: "visit",
    facts: "Open Tue–Sun 7:00–15:00, closed Mondays. Phone (303) 555-0147. Email hello@crumbcraft.example. \"The sourdough is the real thing, crusty outside and soft inside.\" — Ruth B., neighbour. \"I plan my Saturday around their cinnamon buns.\" — Tom H., regular. \"They made our wedding cake exactly as we asked.\" — Maya and Leo, married in June.",
    mustInclude: "Say when the oven opens.",
    style: "warm",
    accent: "amber",
  }),
  minimum: QUALITY_MINIMUM,
  golden: () => buildGoldenPlan(bakery.request, {
    tagline: "Sourdough, pastries and cakes, baked each morning",
    heroTitle: "Bread worth getting up for",
    heroBody: "Sourdough, pastries and cakes, baked each morning in Lyons.",
    heroCta: "See today's bake",
    heroQuery: "bakery counter with fresh bread",
    aboutTitle: "A neighbourhood bakery",
    aboutBody: "Crumb & Craft bakes in small batches, with flour from Colorado mills and a starter kept going for six years. The oven opens at seven, Tuesday to Sunday, and everything is baked that morning — sourdough, pastries and celebration cakes — so when the day's batch is gone it is gone until tomorrow. The sourdough is the real thing, crusty outside and soft inside.",
    servicesTitle: "From the oven",
    servicesBody: "Baked each morning, while the day's batch lasts.",
    services: [
      { title: "Sourdough loaves", text: "Baked each morning, with a starter kept going for six years." },
      { title: "Morning pastries", text: "Croissants, cinnamon buns and danishes, while they last." },
      { title: "Celebration cakes", text: "Made to order for birthdays and weddings, with a tasting first." },
    ],
    servicesPageTitle: "Bread and classes",
    servicesPageBody: "Beyond the daily bake: a weekly loaf ready to collect on the day you choose, and small Saturday classes on sourdough and pastry — book ahead, as classes are small.",
    servicesPageItems: [
      { title: "Bread subscriptions", text: "A weekly loaf, ready to collect on the day you choose." },
      { title: "Baking classes", text: "Small Saturday classes on sourdough and pastry." },
    ],
    processTitle: "How to get your loaf",
    process: [
      { title: "Choose your loaf", text: "See what is baking today, in the shop or on the menu page." },
      { title: "Order ahead", text: "Call or send a message to hold bread or order a cake." },
      { title: "Collect", text: "Pick it up warm, or eat it here with coffee." },
    ],
    galleryTitle: "From the oven",
    galleryBody: "This week's bake.",
    gallery: [
      { title: "Morning bake", text: "Loaves coming out of the oven at seven.", query: "fresh bread loaves in bakery oven" },
      { title: "Cinnamon buns", text: "A tray of buns, fresh from the oven.", query: "cinnamon buns on tray" },
    ],
    portfolio: { title: "Wedding cake", text: "Three tiers, made for a June wedding.", query: "wedding cake with flowers" },
    hours: [
      { title: "Tue–Sun", text: "7:00–15:00" },
      { title: "Monday", text: "Closed" },
    ],
    testimonials: [
      { name: "Ruth B.", text: "The sourdough is the real thing, crusty outside and soft inside." },
      { name: "Tom H.", text: "I plan my Saturday around their cinnamon buns." },
      { name: "Maya and Leo", text: "They made our wedding cake exactly as we asked." },
    ],
    faq: [
      { title: "Do you sell out?", text: "Yes, some days the popular loaves go early — ordering ahead holds one for you." },
      { title: "Can I order a cake?", text: "Yes, with a week's notice and a tasting first." },
      { title: "When does the oven open?", text: "At seven, Tuesday to Sunday. We are closed on Mondays." },
    ],
    ctaTitle: "Come by for warm bread",
    ctaBody: "The oven opens at seven, Tuesday to Sunday.",
    ctaLabel: "See today's bake",
    contactTitle: "Ask about an order",
    contactBody: "Email hello@crumbcraft.example or call (303) 555-0147 — or send a message below. Order ahead to hold a loaf or a tray of cinnamon buns, or ask about a celebration cake with a week's notice and a tasting first. The oven opens at seven, Tuesday to Sunday, and we are closed on Mondays. Tom H. plans his Saturday around the cinnamon buns — order ahead and yours will be waiting.",
  } as GoldenContent),
};

const plumber: EvalBrief = {
  id: "plumber",
  label: "Clearflow Plumbing — plumber",
  request: brief({
    name: "Clearflow Plumbing",
    industry: "Plumbing",
    description: "Leak repairs, boiler service and bathroom refits for homes across Lyons, with a clear quote before work starts.",
    audience: "Homeowners and landlords in Lyons",
    personality: ["Professional", "Trustworthy"],
    goal: "leads",
    facts: "Open Mon–Fri 8:00–17:00, emergency call-outs any time. Phone (303) 555-0163. Email help@clearflow.example. \"They found the leak in an hour and fixed it the same day.\" — Greg P., homeowner. \"Clear price before the work started, no surprises after.\" — Helen S., landlord. \"Polite, tidy, and the boiler has run fine since.\" — Omar F., homeowner.",
    mustInclude: "Say that the quote comes before the work.",
    accent: "blue",
  }),
  minimum: QUALITY_MINIMUM,
  golden: () => buildGoldenPlan(plumber.request, {
    tagline: "Leaks, boilers and bathrooms, fixed properly",
    heroTitle: "Plumbing fixed properly, first time",
    heroBody: "Leaks, boilers and bathrooms for homes across Lyons, with a clear quote before work starts.",
    heroCta: "Request a visit",
    heroQuery: "plumber fixing sink",
    aboutTitle: "Local plumbers, not a call centre",
    aboutBody: "Clearflow is two plumbers and an apprentice, working from Lyons and answering their own phone. Leaks, boilers and bathroom refits for homes across Lyons — every job starts with a look and a clear quote before any work starts, and emergency call-outs run any time. Greg P. had a leak found in an hour and fixed the same day; Helen S. had the quote confirmed before the work started.",
    servicesTitle: "What we fix",
    servicesBody: "Every job starts with a look and a clear quote, before any work starts.",
    services: [
      { title: "Leak repairs", text: "Leaks found and fixed, with the pipework left tidy." },
      { title: "Boiler service", text: "Annual service and safety checks for boilers of all ages." },
      { title: "Bathroom refits", text: "New suites, showers and tiling, fitted around your week." },
    ],
    servicesPageTitle: "Smaller jobs",
    servicesPageBody: "Fixed in one visit, in most cases: blocked drains cleared with the cause explained, and drips, running toilets and worn washers sorted while we are there.",
    servicesPageItems: [
      { title: "Drain clearing", text: "Blocked drains cleared, with the cause explained." },
      { title: "Tap and toilet fixes", text: "Drips, running toilets and worn washers, sorted in one visit." },
    ],
    processTitle: "How a job works",
    process: [
      { title: "Tell us the problem", text: "Call or send a message with what is wrong and where." },
      { title: "We visit and quote", text: "A plumber looks, explains the fix, and confirms the cost first." },
      { title: "Fixed and checked", text: "The work is done, tested, and left clean." },
    ],
    galleryTitle: "Recent jobs",
    galleryBody: "Work finished in the last few weeks.",
    gallery: [
      { title: "New bathroom", text: "A refit finished last month.", query: "plumber fitting bathroom" },
      { title: "Boiler service", text: "Annual service in progress.", query: "plumber servicing boiler" },
    ],
    portfolio: { title: "Bathroom refit", text: "Suite, shower and tiling in a small family bathroom.", query: "finished bathroom with shower" },
    hours: [
      { title: "Mon–Fri", text: "8:00–17:00" },
      { title: "Emergencies", text: "Call-outs any time" },
    ],
    testimonials: [
      { name: "Greg P.", text: "They found the leak in an hour and fixed it the same day." },
      { name: "Helen S.", text: "Clear price before the work started, no surprises after." },
      { name: "Omar F.", text: "Polite, tidy, and the boiler has run fine since." },
    ],
    faq: [
      { title: "Do you charge for a visit?", text: "A first look is free when the work goes ahead with us." },
      { title: "How fast can you come?", text: "Same-day visits for leaks, and emergency call-outs any time." },
      { title: "Do you work weekends?", text: "Weekdays 8:00–17:00, and emergency call-outs any time." },
    ],
    ctaTitle: "Got a leak?",
    ctaBody: "Call or send a message and we will book a visit.",
    ctaLabel: "Request a visit",
    contactTitle: "Tell us what needs fixing",
    contactBody: "Email help@clearflow.example or call (303) 555-0163 — or send a message below. Tell us what is wrong and where, and a plumber will visit, explain the fix, and confirm the quote before any work starts. Leaks get a same-day visit, and emergency call-outs run any time — open Monday to Friday, 8:00 to 17:00. For an emergency, call (303) 555-0163 any time — call-outs run around the clock, and a plumber will talk through what to do until they arrive.",
  } as GoldenContent),
};

const tutor: EvalBrief = {
  id: "tutor",
  label: "Bright Path Tutoring — tutor",
  request: brief({
    name: "Bright Path Tutoring",
    industry: "Tutoring",
    description: "One-to-one maths, science and exam prep in Lyons and online, planned around each student.",
    audience: "Parents and students in Lyons",
    personality: ["Friendly", "Professional"],
    goal: "bookings",
    facts: "Sessions Mon–Thu 15:30–19:30, Sat 9:00–13:00. Phone (303) 555-0119. Email learn@brightpath.example. \"My daughter went from dreading maths to asking for extra practice.\" — Karen L., parent. \"Patient, clear, and always on time.\" — Dev A., student. \"The exam plan kept us calm all term.\" — Priya and Sam, parents.",
    mustInclude: "Say sessions are one-to-one.",
    accent: "green",
  }),
  minimum: QUALITY_MINIMUM,
  golden: () => buildGoldenPlan(tutor.request, {
    tagline: "One-to-one maths, science and exam prep",
    heroTitle: "Tutoring that meets your child where they are",
    heroBody: "One-to-one maths, science and exam prep in Lyons and online.",
    heroCta: "Book a first session",
    heroQuery: "tutor and student studying together",
    aboutTitle: "Tutors who teach, not lecture",
    aboutBody: "Bright Path is a small team of tutors who plan each session around one student, not a worksheet pile. Sessions are one-to-one — maths, science and exam prep, in Lyons and online — planned around the student, the subject and the exam date. Karen L.'s daughter went from dreading maths to asking for extra practice, and Priya and Sam say the exam plan kept them calm all term.",
    servicesTitle: "Subjects we teach",
    servicesBody: "Every session is one-to-one, planned around the student.",
    services: [
      { title: "Maths", text: "From times tables to calculus, at the student's pace." },
      { title: "Science", text: "Biology, chemistry and physics, with experiments where they help." },
      { title: "Exam prep", text: "A study plan for the term, with practice papers and review." },
    ],
    servicesPageTitle: "More subjects",
    servicesPageBody: "Ask about anything not listed here: reading support for younger readers, and college essays — planning and drafts for application essays, at the student's pace.",
    servicesPageItems: [
      { title: "Reading support", text: "Phonics and comprehension for younger readers, at the child's pace." },
      { title: "College essays", text: "Planning and drafts for application essays, with review at each step." },
    ],
    processTitle: "How tutoring starts",
    process: [
      { title: "Tell us the goal", text: "A short call about the subject, the level and the exam date." },
      { title: "Meet your tutor", text: "A first session to see how tutor and student work together." },
      { title: "Learn each week", text: "Regular sessions, with a short note home after each one." },
    ],
    galleryTitle: "Learning together",
    galleryBody: "Sessions in the study room.",
    gallery: [
      { title: "One-to-one session", text: "Working through a maths problem together.", query: "tutor helping student with maths" },
      { title: "Study corner", text: "A quiet corner set up for reading practice.", query: "child reading with tutor" },
    ],
    portfolio: { title: "Exam plan", text: "A term plan pinned up for a student.", query: "student studying at desk" },
    hours: [
      { title: "Mon–Thu", text: "15:30–19:30" },
      { title: "Saturday", text: "9:00–13:00" },
    ],
    testimonials: [
      { name: "Karen L.", text: "My daughter went from dreading maths to asking for extra practice." },
      { name: "Dev A.", text: "Patient, clear, and always on time." },
      { name: "Priya and Sam", text: "The exam plan kept us calm all term." },
    ],
    faq: [
      { title: "Where do sessions happen?", text: "At your home, online, or in our Lyons study room — whichever suits the student best." },
      { title: "How long is a session?", text: "One hour, with a short break for younger students, and a short note home after each session." },
      { title: "Can sessions move online?", text: "Yes — at your home, online, or in our Lyons study room." },
    ],
    ctaTitle: "Ready to start?",
    ctaBody: "Book a first session and meet your tutor.",
    ctaLabel: "Book a first session",
    contactTitle: "Tell us what your child needs",
    contactBody: "Email learn@brightpath.example or call (303) 555-0119 — or send a message below. Tell us the subject, the level and the exam date, and we will set up a first session to see how tutor and student work together. Sessions run Monday to Thursday, 3:30 to 7:30, and Saturday mornings, 9:00 to 1:00 — at your home, online, or in our Lyons study room.",
  } as GoldenContent),
};

const restaurant: EvalBrief = {
  id: "restaurant",
  label: "The Copper Table — restaurant",
  request: brief({
    name: "The Copper Table",
    industry: "Restaurant",
    description: "A small neighbourhood restaurant in Lyons, cooking seasonally from a wood oven.",
    audience: "Neighbours and visitors looking for a quiet dinner",
    personality: ["Premium", "Calm"],
    goal: "bookings",
    pages: ["about", "services", "menu", "contact"],
    noPrices: false,
    mustAvoid: deriveMustAvoid(ALL_FEATURES, false),
    facts: "Open Wed–Sun 17:00–22:00. Phone (303) 555-0175. Email tables@coppertable.example. Roast chicken $19, mushroom pasta $16, chocolate tart $9. \"The roast chicken alone is worth the drive.\" — Dana R., regular. \"Quiet room, kind staff, and the pasta is spot on.\" — Marco L., visitor. \"We come every Friday and the tart never misses.\" — Ana and Ben, locals.",
    mustInclude: "Say the menu changes with the season.",
    style: "elegant",
    accent: "rose",
  }),
  minimum: QUALITY_MINIMUM,
  golden: () => buildGoldenPlan(restaurant.request, {
    tagline: "Seasonal cooking from the wood oven",
    heroTitle: "Dinner from the wood oven",
    heroBody: "A small neighbourhood restaurant in Lyons, cooking seasonally from a wood oven.",
    heroCta: "Book a table",
    heroQuery: "restaurant table with candles",
    aboutTitle: "A small room, a hot oven",
    aboutBody: "The Copper Table seats forty, cooks over wood, and changes the menu with the season. A small neighbourhood restaurant in Lyons — roast chicken from the wood oven, mushroom pasta, chocolate tart — in a quiet room with kind staff. Ana and Ben come every Friday, and the tart never misses.",
    servicesTitle: "Beyond dinner",
    servicesBody: "The room and the kitchen, for more than a table for two.",
    services: [
      { title: "Private dining", text: "A back room for up to fourteen, with a set menu." },
      { title: "Takeaway", text: "The main dishes, boxed to take home." },
    ],
    servicesPageTitle: "Private dining and takeaway",
    servicesPageBody: "Ask when you book: a back room for up to fourteen with a set menu, and the main dishes boxed to take home — roast chicken, mushroom pasta and chocolate tart.",
    servicesPageItems: [
      { title: "Private dining", text: "A back room for up to fourteen, with a set menu." },
      { title: "Takeaway", text: "The main dishes, boxed to take home." },
    ],
    processTitle: "An evening here",
    process: [
      { title: "Book a table", text: "Call or send a message with the day, time and party size." },
      { title: "Arrive hungry", text: "The menu changes with the season, so ask what is new." },
      { title: "Stay a while", text: "Dessert and coffee, with no rush to leave." },
    ],
    galleryTitle: "The room and the oven",
    galleryBody: "Evenings at the Copper Table.",
    gallery: [
      { title: "Wood oven", text: "The oven at full heat before service.", query: "wood fired oven restaurant" },
      { title: "Dining room", text: "Tables set for the evening.", query: "restaurant dining room evening" },
    ],
    portfolio: { title: "Roast chicken", text: "The house dish, from the wood oven.", query: "roast chicken dish restaurant" },
    hours: [
      { title: "Wed–Sun", text: "17:00–22:00" },
      { title: "Mon–Tue", text: "Closed" },
    ],
    testimonials: [
      { name: "Dana R.", text: "The roast chicken alone is worth the drive." },
      { name: "Marco L.", text: "Quiet room, kind staff, and the pasta is spot on." },
      { name: "Ana and Ben", text: "We come every Friday and the tart never misses." },
    ],
    faq: [
      { title: "Do I need to book?", text: "Booking holds a table; walk-ins are welcome when there is room, and the room seats forty." },
      { title: "Do you cater for allergies?", text: "Tell us when you book and the kitchen will plan around it." },
      { title: "What is the house dish?", text: "The roast chicken, from the wood oven — worth the drive." },
    ],
    ctaTitle: "Hungry tonight?",
    ctaBody: "Book a table for this evening.",
    ctaLabel: "Book a table",
    contactTitle: "Book a table or ask a question",
    contactBody: "Email tables@coppertable.example or call (303) 555-0175 — or send a message below. Tell us the day, time and party size, and whether the kitchen should plan around an allergy — the menu changes with the season, so ask what is new. The menu lists roast chicken, mushroom pasta and chocolate tart. Open Wednesday to Sunday, 17:00 to 22:00.",
    menu: {
      title: "Dinner menu",
      body: "Cooked to order, from the wood oven, and changed with the season. Roast chicken $19, mushroom pasta $16, chocolate tart $9 — the house dishes, every evening.",
      items: [
        { title: "Roast chicken", text: "Half chicken, roast potatoes and green beans.", price: "$19" },
        { title: "Mushroom pasta", text: "Fresh pasta, wild mushrooms and parmesan.", price: "$16" },
        { title: "Chocolate tart", text: "Dark chocolate, sea salt and cream.", price: "$9" },
      ],
    },
  } as GoldenContent),
};

/** Northside Bike Works, from the Studio test answers — the same request
 *  and plan the converter tests already use. */
const northside: EvalBrief = {
  id: "northside",
  label: "Northside Bike Works — bicycle repair",
  request: { ...northsideRequest(), demoMode: true },
  minimum: QUALITY_MINIMUM,
  golden: () => northsidePlan(),
};

export const EVAL_BRIEFS: EvalBrief[] = [northside, taxi, bakery, plumber, tutor, restaurant];
