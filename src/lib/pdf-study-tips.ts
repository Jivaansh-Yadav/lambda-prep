/**
 * Curated study tips & Doxxmarks revision prompts shown at random above the
 * Lambda ghost silhouette while a PDF loads.
 *
 * Tips are concise enough to read in one glance during the brief load window
 * and cover every ICSE/ISC subject, smart ways to use the PDF reader, and
 * gentle reminders to revise chapters in Doxxmarks before practice tests.
 */

export type PdfStudyTip = {
  text: string;
  category:
    | "doxxmarks"
    | "fliky"
    | "viewer"
    | "maths"
    | "physics"
    | "chemistry"
    | "biology"
    | "english"
    | "history"
    | "geography"
    | "computer"
    | "commerce"
    | "hindi"
    | "exams"
    | "pun"
    | "motivation";
};

export const PDF_STUDY_TIPS: readonly PdfStudyTip[] = [
  // Doxxmarks revision & practice-test prompts (24 tips)
  {
    category: "doxxmarks",
    text: "Revise the chapter summary in Doxxmarks before attempting a practice test here.",
  },
  {
    category: "doxxmarks",
    text: "Stuck on a past paper question? Check the exact chapter notes in Doxxmarks first.",
  },
  {
    category: "doxxmarks",
    text: "Skim key definitions on Doxxmarks for 5 minutes before jumping into a specimen paper.",
  },
  {
    category: "doxxmarks",
    text: "Pair these PYQs with Doxxmarks chapter cards to lock in concepts faster.",
  },
  {
    category: "doxxmarks",
    text: "Before solving a timed mock test, do a quick chapter sweep on Doxxmarks.",
  },
  {
    category: "doxxmarks",
    text: "After checking answers here, revisit every weak chapter in Doxxmarks the same day.",
  },
  {
    category: "doxxmarks",
    text: "Use Doxxmarks to map out the syllabus weightage, then drill those chapters with these PDFs.",
  },
  {
    category: "doxxmarks",
    text: "First learn the chapter clearly in Doxxmarks — then test your speed on this paper.",
  },
  {
    category: "doxxmarks",
    text: "Missed a tricky MCQ? Bookmark it here and review that topic on Doxxmarks tonight.",
  },
  {
    category: "doxxmarks",
    text: "Keep Doxxmarks open in another tab to verify formulas and dates while practicing.",
  },
  {
    category: "doxxmarks",
    text: "Try recalling the chapter outline in Doxxmarks before opening the answer key.",
  },
  {
    category: "doxxmarks",
    text: "Doxxmarks helps you spot what to revise first; this library helps you master solving it.",
  },
  {
    category: "doxxmarks",
    text: "Warm up with one short chapter revision on Doxxmarks before your next practice test.",
  },
  {
    category: "doxxmarks",
    text: "Finished a school preboard PDF? Note weak topics and clear them in Doxxmarks.",
  },
  {
    category: "doxxmarks",
    text: "Don't memorize blindly — check the chapter breakdown in Doxxmarks, then practice here.",
  },
  {
    category: "doxxmarks",
    text: "Plan a 2-step loop: revise the chapter on Doxxmarks, then solve 20 minutes of PYQs here.",
  },
  {
    category: "doxxmarks",
    text: "Use Doxxmarks for crisp last-minute chapter revision the morning before a test.",
  },
  {
    category: "doxxmarks",
    text: "Test yourself honestly here, then jump to Doxxmarks to turn red topics green.",
  },
  {
    category: "doxxmarks",
    text: "Before tackling competency-focused questions, refresh the core chapter in Doxxmarks.",
  },
  {
    category: "doxxmarks",
    text: "Looking for structured chapter-by-chapter revision? Head to Doxxmarks right alongside this PDF.",
  },
  {
    category: "doxxmarks",
    text: "Tick off each chapter in Doxxmarks as you finish its corresponding question bank here.",
  },
  {
    category: "doxxmarks",
    text: "New chapter feels overwhelming? Start with Doxxmarks overview notes before these worksheets.",
  },
  {
    category: "doxxmarks",
    text: "Reviewing board marking schemes? Cross-check chapter points on Doxxmarks for clarity.",
  },
  {
    category: "doxxmarks",
    text: "Build confidence step by step: Doxxmarks revision first, practice paper second, review third.",
  },
  {
    category: "doxxmarks",
    text: "Ready for real exam pressure? Launch Quiz Mode on Doxxmarks to test your speed and accuracy.",
  },
  {
    category: "doxxmarks",
    text: "Take a timed chapter quiz in Doxxmarks right after reading this PDF to lock it in memory.",
  },
  {
    category: "doxxmarks",
    text: "Don't just skim answers — switch on Doxxmarks Quiz Mode and score yourself honestly.",
  },
  {
    category: "doxxmarks",
    text: "Treat Doxxmarks quizzes like mini board exams: timer on, notes closed, zero peeking.",
  },
  {
    category: "doxxmarks",
    text: "Finished revising a unit? Drill mixed MCQs in Doxxmarks Quiz Mode to catch blind spots fast.",
  },
  {
    category: "doxxmarks",
    text: "Check your Doxxmarks quiz accuracy after every chapter and retake weak topics until you hit 90%+.",
  },
  {
    category: "doxxmarks",
    text: "Swap passive re-reading for a 5-minute Doxxmarks Quiz Mode sprint — active recall wins boards.",
  },
  {
    category: "doxxmarks",
    text: "Warm up with a quick Doxxmarks test before attempting a full 3-hour specimen paper here.",
  },

  // Using this PDF viewer & library effectively (12 tips)
  {
    category: "viewer",
    text: "Save this PDF for offline use so you can keep revising even without internet.",
  },
  {
    category: "viewer",
    text: "Switch to Pen mode to solve numericals or circle tricky lines directly on the page.",
  },
  {
    category: "viewer",
    text: "Use the Text tool inside Pen mode to leave short hints and formulas on tough pages.",
  },
  {
    category: "viewer",
    text: "Try Dark invert mode for late-night revision sessions that are gentler on your eyes.",
  },
  {
    category: "viewer",
    text: "Use Ctrl/Cmd + F inside the reader to jump straight to any chapter or keyword.",
  },
  {
    category: "viewer",
    text: "Highlight common mistakes in yellow so your second revision takes half the time.",
  },
  {
    category: "viewer",
    text: "Bookmark high-value papers now so they are one tap away the week before boards.",
  },
  {
    category: "viewer",
    text: "Open fullscreen mode to see page thumbnails in the sidebar and skim papers quickly.",
  },
  {
    category: "viewer",
    text: "Use the Hand tool when zoomed in on dense diagrams, maps, or geometry figures.",
  },
  {
    category: "viewer",
    text: "Download your annotated copy after marking solutions to keep your notes forever.",
  },
  {
    category: "viewer",
    text: "Turn on Page Fit before reading question papers so every option stays in view.",
  },
  {
    category: "viewer",
    text: "Your reading position saves automatically — resume right where you left off anytime.",
  },

  // Mathematics (10 tips)
  {
    category: "maths",
    text: "In Maths, solve every missed problem from scratch without peeking at the solution step.",
  },
  {
    category: "maths",
    text: "Write given values and the exact formula first — step marks save entire papers.",
  },
  {
    category: "maths",
    text: "Keep a single error sheet for sign slips, wrong units, and forgotten +C constants.",
  },
  {
    category: "maths",
    text: "Time yourself on Section B structured problems; speed comes from neat rough work.",
  },
  {
    category: "maths",
    text: "For Trigonometry identities, always transform the more complex side into the simpler one.",
  },
  {
    category: "maths",
    text: "In Geometry proofs, mark equal angles and parallel lines on the diagram before writing.",
  },
  {
    category: "maths",
    text: "Check matrix dimensions before multiplying — it catches silly errors in two seconds.",
  },
  {
    category: "maths",
    text: "In Mensuration, keep π unexpanded until the final step so factors cancel cleanly.",
  },
  {
    category: "maths",
    text: "Re-attempt 5 mixed Maths problems every morning instead of cramming one chapter all day.",
  },
  {
    category: "maths",
    text: "Box your final numerical answer with its correct unit so examiners spot it immediately.",
  },

  // Physics (10 tips)
  {
    category: "physics",
    text: "In Physics, always convert every quantity to SI units before plugging into a formula.",
  },
  {
    category: "physics",
    text: "Draw ray diagrams with sharp arrows on every ray and label F, 2F, and O clearly.",
  },
  {
    category: "physics",
    text: "In Electricity numericals, simplify series and parallel branches one loop at a time.",
  },
  {
    category: "physics",
    text: "Learn the exact reason behind every law — ICSE 'give reason' questions test logic, not bulk.",
  },
  {
    category: "physics",
    text: "For Calorimetry, clearly separate heat lost by the hot body from heat gained by the cold one.",
  },
  {
    category: "physics",
    text: "Check vector directions and sign conventions in lenses and mirrors before calculating.",
  },
  {
    category: "physics",
    text: "Practice deriving formulas once — it makes remembering units and relationships effortless.",
  },
  {
    category: "physics",
    text: "Always state the physical principle used (like Conservation of Energy) before solving.",
  },
  {
    category: "physics",
    text: "Keep a one-page cheat sheet of SI units, symbols, and constants inside your study folder.",
  },
  {
    category: "physics",
    text: "In Radioactivity questions, double-check that mass numbers and atomic numbers both balance.",
  },

  // Chemistry (10 tips)
  {
    category: "chemistry",
    text: "In Chemistry, always write balanced equations with conditions like heat, catalyst, or pressure.",
  },
  {
    category: "chemistry",
    text: "Group chemical tests by observation (colour, precipitate, gas smell) for instant recall.",
  },
  {
    category: "chemistry",
    text: "Practice IUPAC naming daily — 10 structures a day locks in every priority rule.",
  },
  {
    category: "chemistry",
    text: "In Mole Concept problems, check whether the question asks for grams, moles, or volume at STP.",
  },
  {
    category: "chemistry",
    text: "Note colour changes for NaOH and NH₄OH tests in a clean comparison table.",
  },
  {
    category: "chemistry",
    text: "Master periodic trends by understanding atomic size and nuclear charge, not rote lists.",
  },
  {
    category: "chemistry",
    text: "In Electrolysis, clearly distinguish reactions happening at the anode versus the cathode.",
  },
  {
    category: "chemistry",
    text: "Never skip state symbols or 'conc.' vs 'dil.' labels when writing acid equations.",
  },
  {
    category: "chemistry",
    text: "Flashcard common names alongside chemical formulas (like Oleum, Slaked Lime, Brine).",
  },
  {
    category: "chemistry",
    text: "Re-write organic conversion roadmaps from memory once a week.",
  },

  // Biology (9 tips)
  {
    category: "biology",
    text: "In Biology, label diagrams neatly on one side using straight, non-crossing pointer lines.",
  },
  {
    category: "biology",
    text: "Write answers in crisp bullet points using exact biological terms examiners look for.",
  },
  {
    category: "biology",
    text: "For 'give location and function' questions, state the exact place first in one clean line.",
  },
  {
    category: "biology",
    text: "Practice drawing cross-sections of the heart, eye, ear, and nephron from blank paper.",
  },
  {
    category: "biology",
    text: "In Genetics, always write the Punnett square and state both genotype and phenotype ratios.",
  },
  {
    category: "biology",
    text: "Differentiate confusing pairs (mitosis vs meiosis, xylem vs phloem) in two-column tables.",
  },
  {
    category: "biology",
    text: "Underline key scientific keywords in long-answer responses to help readability.",
  },
  {
    category: "biology",
    text: "Revise plant hormones and human endocrine glands by pairing gland, hormone, and disorder.",
  },
  {
    category: "biology",
    text: "Don't just read diagrams — cover the labels and quiz yourself out loud.",
  },

  // English Language & Literature (9 tips)
  {
    category: "english",
    text: "In English essays, spend 5 minutes planning 4 focused paragraphs before writing a word.",
  },
  {
    category: "english",
    text: "Read comprehension passages twice: once for flow, once while underlining exact clues.",
  },
  {
    category: "english",
    text: "Keep précis writing inside the exact word box and avoid copying whole lines verbatim.",
  },
  {
    category: "english",
    text: "In Literature, back every character trait with a short quote or exact scene moment.",
  },
  {
    category: "english",
    text: "Notice who is speaking, to whom, and why in every Julius Caesar or Macbeth extract.",
  },
  {
    category: "english",
    text: "In transformation of sentences, verify your meaning didn't shift after rewriting.",
  },
  {
    category: "english",
    text: "Check letter and email formats right before the exam — free marks shouldn't slip away.",
  },
  {
    category: "english",
    text: "Use strong, natural vocabulary instead of forcing rare words that break sentence flow.",
  },
  {
    category: "english",
    text: "Read poetry aloud once to catch imagery, tone shifts, and figures of speech naturally.",
  },

  // History & Civics (7 tips)
  {
    category: "history",
    text: "Build a crisp timeline of dates and movements instead of memorizing isolated years.",
  },
  {
    category: "history",
    text: "In History, structure long answers into Causes, Main Events, and Consequences.",
  },
  {
    category: "history",
    text: "Compare similar topics (like Moderates vs Assertives) side by side for faster recall.",
  },
  {
    category: "history",
    text: "In Civics, match exact constitutional terms like quorum, tenure, and original jurisdiction.",
  },
  {
    category: "history",
    text: "Read picture-study captions carefully — identify the person/event before answering sub-parts.",
  },
  {
    category: "history",
    text: "Write one clear point per mark so structured answers stay sharp and easy to grade.",
  },
  {
    category: "history",
    text: "Revise UN organs and powers using a simple one-page hierarchy chart.",
  },

  // Geography (7 tips)
  {
    category: "geography",
    text: "On Geography maps, mark exact locations with neat arrowheads and write names in BLOCK letters.",
  },
  {
    category: "geography",
    text: "Practice toposheet 4-figure and 6-figure grid references regularly until they feel automatic.",
  },
  {
    category: "geography",
    text: "Check the map scale and legend before estimating distance, area, or drainage pattern.",
  },
  {
    category: "geography",
    text: "Remember soil and crop chapters by pairing region, climate, soil type, and key state.",
  },
  {
    category: "geography",
    text: "In Climate data tables, check total rainfall and coldest month before naming the climate.",
  },
  {
    category: "geography",
    text: "Always give a geographic reason (monsoon winds, latitude, relief) for climate answers.",
  },
  {
    category: "geography",
    text: "Do 10 minutes of blank India map marking twice a week for effortless full marks.",
  },

  // Computer Applications / Computer Science (7 tips)
  {
    category: "computer",
    text: "In Java output questions, dry-run variables in a neat table row by row.",
  },
  {
    category: "computer",
    text: "Never forget semicolons, braces, and exact return types when writing Java methods on paper.",
  },
  {
    category: "computer",
    text: "Always double-check integer division (5 / 2 is 2) and post-increment (x++ vs ++x).",
  },
  {
    category: "computer",
    text: "Include brief comments and a small variable description table at the end of programs.",
  },
  {
    category: "computer",
    text: "Memorize string and Math helper methods with their exact parameter and return types.",
  },
  {
    category: "computer",
    text: "Trace edge cases (0, negative numbers, empty strings) before finalizing any algorithm.",
  },
  {
    category: "computer",
    text: "Practice writing clean loop bounds (< length vs <= length - 1) to avoid off-by-one slips.",
  },

  // Economics, Commerce & Hindi (6 tips)
  {
    category: "commerce",
    text: "In Economics, draw neat demand/supply curves with labelled axes, arrows, and equilibrium E.",
  },
  {
    category: "commerce",
    text: "Support Commerce answers with real everyday examples — examiners reward clarity.",
  },
  {
    category: "commerce",
    text: "Use exact definitions for terms like elasticity, inflation, and capital formation.",
  },
  {
    category: "hindi",
    text: "In Hindi essays, keep spelling (मात्रा) clean and write concise, well-linked paragraphs.",
  },
  {
    category: "hindi",
    text: "Review common मुहावरे, पर्यायवाची, and विलोम शब्द for 10 minutes every few days.",
  },
  {
    category: "hindi",
    text: "In Hindi literature, clearly explain the poet's or author's central message in your own words.",
  },

  // General Exam Strategy & Focus (8 tips)
  {
    category: "exams",
    text: "Use your 15-minute reading time to pick the easiest Section B questions first.",
  },
  {
    category: "exams",
    text: "Leave 10 minutes at the end of every mock test solely to re-check calculations and numbering.",
  },
  {
    category: "exams",
    text: "Active recall beats re-reading: close the PDF and write 3 key points from memory.",
  },
  {
    category: "exams",
    text: "Study in focused 45-minute sprints followed by a short screen-free stretch break.",
  },
  {
    category: "exams",
    text: "Sleep locks in memory — a well-rested brain solves faster than an exhausted all-nighter.",
  },
  {
    category: "exams",
    text: "Keep water beside your desk; even mild dehydration quietly hurts exam concentration.",
  },
  {
    category: "exams",
    text: "Review yesterday's mistakes for 5 minutes before starting a brand-new chapter today.",
  },
  {
    category: "exams",
    text: "One solved past paper under real timing teaches more than three hours of passive reading.",
  },

  // Chemistry puns & memory jokes (16)
  { category: "pun", text: "Never trust atoms — they literally make up everything, including your exam syllabus." },
  { category: "pun", text: "OIL RIG saves lives: Oxidation Is Loss (of electrons), Reduction Is Gain." },
  { category: "pun", text: "Are you made of copper and tellurium? Because you're Cu-Te — and CuSO₄ is still blue." },
  { category: "pun", text: "I told a Chemistry joke in class. Zero reaction — it must have been a noble gas." },
  { category: "pun", text: "Remember: a mole isn't just digging your GPA's grave — it's 6.022 × 10²³ particles." },
  { category: "pun", text: "Gold walked into the lab and yelled 'Au!' — Silver just answered 'Ag, not again.'" },
  { category: "pun", text: "If you're not part of the solution, you're part of the precipitate. Check your NaOH table." },
  { category: "pun", text: "Anion sounds like 'a negative ion' — and cations are paws-itively charged." },
  { category: "pun", text: "Potassium (K) is that friend who replies 'K' and explodes violently when water gets involved." },
  { category: "pun", text: "Chemists never die; they just reach equilibrium and stop reacting." },
  { category: "pun", text: "Want to hear a joke about Sodium? Na." },
  { category: "pun", text: "Want to hear a joke about Sodium Hypobromite? NaBrO." },
  { category: "pun", text: "Avogadro loved calling people — too bad his number is 6.022 × 10²³." },
  { category: "pun", text: "HCl and NaOH broke up. Honestly, their relationship was too neutral." },
  { category: "pun", text: "Bases are basically bitter; acids are always sour — like your mood during mole numericals." },
  { category: "pun", text: "Lead (Pb) is heavy because it carries 'plumbum' — just like your bag before Chemistry practicals." },

  // Physics puns & memory jokes (15)
  { category: "pun", text: "Entropy always increases — starting cleanly with your desk five minutes into revision." },
  { category: "pun", text: "Newton's first law: an object at rest stays asleep until an alarm acts on it." },
  { category: "pun", text: "Heisenberg got pulled over. Cop: 'Know how fast you went?' Him: 'No, but I know where I am.'" },
  { category: "pun", text: "I'm reading a book on anti-gravity. Honestly, it's impossible to put down." },
  { category: "pun", text: "A photon checks into a hotel. Bellhop asks about luggage; it says, 'I'm travelling light.'" },
  { category: "pun", text: "Resistance is futile — unless you put resistors in parallel, then it gets smaller." },
  { category: "pun", text: "Potential energy is just kinetic energy procrastinating at the top of a hill." },
  { category: "pun", text: "Ohm's Law: V = IR. Forget it once and current events get shocking fast." },
  { category: "pun", text: "Light bends towards the normal when slowing down — even photons know how to behave in denser crowds." },
  { category: "pun", text: "Schrödinger's exam paper: until results drop, you both topped and bombed simultaneously." },
  { category: "pun", text: "Time flies like an arrow; gravity drags everything else down at 9.8 m/s²." },
  { category: "pun", text: "Work = Force × Displacement. Staring at a wall for 3 hours is still zero joules." },
  { category: "pun", text: "Frequency (Hz) is how often you check the clock during a 3-hour Physics paper." },
  { category: "pun", text: "Transformers step up voltage; preboards step up panic." },
  { category: "pun", text: "Two waves walked past each other destructively and vanished — just like your free weekend." },

  // Biology puns & memory jokes (14)
  { category: "pun", text: "Mitochondria is the powerhouse of the cell — the one fact humanity refuses to forget." },
  { category: "pun", text: "Arteries carry blood Away from the heart (both start with A). Don't let veins fool you." },
  { category: "pun", text: "What did the cell say when its sister stepped on its foot? 'Mitosis!'" },
  { category: "pun", text: "Why didn't the skeleton fight during Biology? No guts — literally." },
  { category: "pun", text: "Xylem carries water up like a straw; Phloem carries food everywhere like delivery." },
  { category: "pun", text: "Meiosis divides twice to make 4 unique cells; Mitosis just copies homework." },
  { category: "pun", text: "A red blood cell has no nucleus — just vibes and haemoglobin carrying O₂." },
  { category: "pun", text: "If ATP is cellular currency, I'm running strictly on overdraft during exams." },
  { category: "pun", text: "Stomata open for CO₂ and close when thirsty — basically an introvert with gas exchange." },
  { category: "pun", text: "DNA stands for Deoxyribonucleic Acid — and 'Don't Nap Again' before Bio." },
  { category: "pun", text: "Nephron does the real dirty work in your kidney — literally filtering your bad choices." },
  { category: "pun", text: "Dominant alleles talk louder in Punnett squares; recessive ones only show up when paired." },
  { category: "pun", text: "Sympathetic nervous system says 'fight or flight'; parasympathetic says 'sleep through class.'" },
  { category: "pun", text: "Ribosomes are tiny factories making proteins — zero coffee breaks, zero excuses." },

  // Maths puns & memory jokes (14)
  { category: "pun", text: "Parallel lines have so much in common. It's genuinely tragic they'll never meet." },
  { category: "pun", text: "Why was 6 afraid of 7? Because 7 8 9 — and ruined the arithmetic progression." },
  { category: "pun", text: "Remember SOH-CAH-TOA before Trigonometry turns your triangle into a crime scene." },
  { category: "pun", text: "Dividing by zero is undefined — just like my sleep schedule before Maths boards." },
  { category: "pun", text: "Without geometry, life is genuinely pointless." },
  { category: "pun", text: "A circle has no beginning and no end — much like my pending Maths homework." },
  { category: "pun", text: "Old mathematicians never die; they just lose a few of their functions." },
  { category: "pun", text: "Statistics is like a bikini: what it reveals is interesting, what it hides is crucial." },
  { category: "pun", text: "Why did the obtuse angle go to the beach? Because it was always over 90 degrees." },
  { category: "pun", text: "i (√−1) is imaginary — just like the extra 10 minutes you thought you had left." },
  { category: "pun", text: "Two negatives multiply to a positive — unless it's two missed chapters before tomorrow's test." },
  { category: "pun", text: "Pythagoras walked into a bar and ordered a root beer — squared." },
  { category: "pun", text: "Matrices: one wrong sign in row 2 and the entire determinant quietly betrays you." },
  { category: "pun", text: "Probability reminder: guessing all B's on MCQs is brave, not statistically blessed." },

  // History, Civics & Geography puns (14)
  { category: "pun", text: "Those who forget history are doomed to lose 2 marks on the exact date question." },
  { category: "pun", text: "King Henry VIII's marriages: divorced, beheaded, died, divorced, beheaded, survived." },
  { category: "pun", text: "Latitude is flat-itude (horizontal lines); Longitude goes long way (north to south)." },
  { category: "pun", text: "Eastings first, Northings second on toposheets: crawl into the corridor before climbing stairs." },
  { category: "pun", text: "Julius Caesar really said 'Et tu, Brute?' — peak friendship betrayal on the Ides of March." },
  { category: "pun", text: "History is just gossip about people who died before Twitter existed." },
  { category: "pun", text: "Lok Sabha is the lower house, yet it holds the money bills — classic plot twist." },
  { category: "pun", text: "Black soil is called Regur and loves cotton; alluvial soil loves almost everything." },
  { category: "pun", text: "Quit India was 1942 — easy to recall because 'Do or Die' rhymes with leaving excuses behind." },
  { category: "pun", text: "Why did the map go to therapy? It had too many unresolved scale issues." },
  { category: "pun", text: "Stalagmites might reach the ceiling someday; stalactites hold tight so they don't fall." },
  { category: "pun", text: "The Battle of Plassey (1757): the original masterclass in trusting the wrong teammate." },
  { category: "pun", text: "Tropic of Cancer cuts India nearly in half — unlike my syllabus, which cuts my sleep in half." },
  { category: "pun", text: "Quorum is the minimum attendance to pass a law — unlike group study, which runs on vibes." },

  // English & Literature puns (10)
  { category: "pun", text: "Let's eat, Grandma vs Let's eat Grandma — commas literally save lives in English Paper 1." },
  { category: "pun", text: "Affect is usually the Action (verb); Effect is usually the End result (noun)." },
  { category: "pun", text: "A simile uses 'like' or 'as'; a metaphor commits fully and says it IS that thing." },
  { category: "pun", text: "Macbeth: what happens when you take career advice from three strangers in a foggy field." },
  { category: "pun", text: "I stayed up wondering where the sun went — then it dawned on me. Classic pun." },
  { category: "pun", text: "Past, present, and future walked into a bar. Honestly, it was pretty tense." },
  { category: "pun", text: "Précis writing: saying the whole story in one-third the words without sounding like a robot." },
  { category: "pun", text: "Brutus stabbed Caesar 'for Rome' — still the boldest 'it's not you, it's the republic' ever." },
  { category: "pun", text: "Their = ownership, There = place, They're = they are. Guard those 3 marks fiercely." },
  { category: "pun", text: "Oxymorons are real: 'deafening silence', 'bittersweet', and 'quick revision'." },

  // Computer Science / Java puns (10)
  { category: "pun", text: "There are 10 types of people: those who understand binary, and those who don't." },
  { category: "pun", text: "A missing semicolon in Java has ended more peace of mind than any boss fight." },
  { category: "pun", text: "In Java, arrays start at 0 — because counting from 1 was apparently too peaceful." },
  { category: "pun", text: "Stack overflow is great online and terrible during recursion." },
  { category: "pun", text: "Why do Java programmers wear glasses? Because they can't C#." },
  { category: "pun", text: "Integer division: 5 / 2 is 2, not 2.5 — Java silently murders your decimals." },
  { category: "pun", text: "A programmer's partner said 'buy milk, if they have eggs buy 6' — came home with 6 cartons." },
  { category: "pun", text: "Infinite loop: shampoo instructions saying 'lather, rinse, repeat' without a break." },
  { category: "pun", text: "NullPointerException: Java's polite way of saying 'you looked for nothing and found chaos.'" },
  { category: "pun", text: "Dry-run your loop before writing output — guessing prints bugs directly onto your answer sheet." },

  // Economics, Commerce & Exam Life (9)
  { category: "pun", text: "Law of Demand: price goes up, demand drops — except for iced coffee during exam week." },
  { category: "pun", text: "Inflation: when your pocket money stays constant and canteen samosas somehow double." },
  { category: "pun", text: "Assets = Liabilities + Capital. If your balance sheet cries, check both sides twice." },
  { category: "pun", text: "Procrastination is putting off today what you can panic over twice as hard at 2 AM." },
  { category: "pun", text: "Reading the syllabus the night before is basically horror fiction with deadlines." },
  { category: "pun", text: "Highlighted the whole page? Congratulations, you just painted the textbook yellow." },
  { category: "pun", text: "Brain during exam: 4K playback of a 2019 meme, 144p on Chapter 4." },
  { category: "pun", text: "Group study rule: 10% chapters, 90% debating who is more cooked." },
  { category: "pun", text: "Closing this tab won't delete the chapter — better read it once while it's loaded." },
  { category: "pun", text: "Stay pawsitive! One solved past paper at a time beats ten panicked re-reads." },
  { category: "pun", text: "You're doing berry sweet work today — keep those formulas rolling." },
  { category: "pun", text: "Remember, you're one in a melon. Don't compare your prep clock to anyone else's." },
  { category: "pun", text: "Lettuce stay in touch with the syllabus — a quick 10-minute skim beats forgetting it." },

  // Motivational board-exam quotes (15) — also used for the 3-click λ easter egg
  { category: "motivation", text: "Small focused sessions beat marathon panic. Ten honest minutes today compounds into calm on exam day." },
  { category: "motivation", text: "You don't need to finish the whole syllabus tonight — you just need to understand the next page better than yesterday." },
  { category: "motivation", text: "Every hard question you stumble on during practice is one fewer surprise waiting in the exam hall." },
  { category: "motivation", text: "Confidence isn't loud. It's the quiet feeling after you've actually worked through the past paper." },
  { category: "motivation", text: "Progress looks slow right until the week everything clicks together. Keep showing up." },
  { category: "motivation", text: "A neat attempt beats a blank page, and a calm mind beats a rushed one every single time." },
  { category: "motivation", text: "Your effort on ordinary days is what makes your exam day feel ordinary instead of scary." },
  { category: "motivation", text: "Rest is part of revision too. Tired brains leak marks that fresh brains catch effortlessly." },
  { category: "motivation", text: "Stop chasing perfection on page one. Momentum turns shaky starts into solid scores." },
  { category: "motivation", text: "Future you in the exam hall is cheering for the person who didn't close this PDF early." },
  { category: "motivation", text: "Tough chapters are like stiff jar lids — they feel impossible right before they pop open." },
  { category: "motivation", text: "One solved numerical teaches more than staring at five solved examples with a highlighter." },
  { category: "motivation", text: "Consistency is a superpower most people ignore until the final week. You already started." },
  { category: "motivation", text: "Marks measure a single morning, not your whole potential — so breathe deep and do your cleanest work." },
  { category: "motivation", text: "You've already survived every tricky test you worried about before. You'll handle this one too." },
  // Fliky Talkie tips (12)
  { category: "fliky", text: "Need extra practice? Ask Fliky Talkie to generate a downloadable Top 25 Questions PDF with solutions." },
  { category: "fliky", text: "Confused by a tough diagram or numerical? Use the screenshot/selection tool to open it right inside Fliky Talkie." },
  { category: "fliky", text: "Ask Fliky Talkie for a Mermaid flowchart to visualize processes like Photosynthesis, electrolysis, or History timelines." },
  { category: "fliky", text: "Want quick definitions with SI units? Fliky Talkie can turn any chapter into a crisp board-exam cheat sheet." },
  { category: "fliky", text: "Turn passive reading into active recall — ask Fliky Talkie for interactive flashcards or a 5-question MCQ quiz card." },
  { category: "fliky", text: "Ask Fliky Talkie to take you straight to your personalized 2027 board exam timetable PDF poster." },
  { category: "fliky", text: "Need official context? Fliky Talkie searches CISCE PDFs right inside the Lambda Prep library and cites them." },
  { category: "fliky", text: "Ask Fliky Talkie to link you directly to the matching Doxxmarks chapter topic, notes, and quiz mode." },
  { category: "fliky", text: "Tap Auto-Import inside Fliky Talkie to bring the current study PDF into chat (up to 50 pages, including scanned images)." },
  { category: "fliky", text: "Ask Fliky Talkie for a balanced Chemistry equations sheet or Physics formula sprint PDF before your mock test." },
  { category: "fliky", text: "Check the New tab in Fliky's floating side panel to see the latest files added across the last two Drive crawls." },
  { category: "fliky", text: "Hit the shuffle button in Fliky Talkie to explore fresh prompt ideas for PDFs, flowcharts, quizzes, and site shortcuts." },
];

/** Returns a random study tip, avoiding immediate repetition when `excludeText` is passed. */
export function pickRandomStudyTip(
  excludeText?: string | null,
  rng: () => number = Math.random,
): PdfStudyTip {
  if (PDF_STUDY_TIPS.length === 0) {
    return {
      category: "doxxmarks",
      text: "Revise the chapter summary in Doxxmarks before attempting a practice test here.",
    };
  }
  if (PDF_STUDY_TIPS.length === 1) {
    return PDF_STUDY_TIPS[0]!;
  }
  const pool = excludeText
    ? PDF_STUDY_TIPS.filter((tip) => tip.text !== excludeText)
    : PDF_STUDY_TIPS;
  const source = pool.length > 0 ? pool : PDF_STUDY_TIPS;
  const idx = Math.floor(Math.max(0, Math.min(0.999999, rng())) * source.length);
  return source[idx] ?? PDF_STUDY_TIPS[0]!;
}

/** Returns a random motivational quote (for the 3-click λ easter egg & quiet moments). */
export function pickRandomMotivationQuote(
  excludeText?: string | null,
  rng: () => number = Math.random,
): PdfStudyTip {
  const motivational = PDF_STUDY_TIPS.filter((tip) => tip.category === "motivation");
  const base = motivational.length > 0 ? motivational : PDF_STUDY_TIPS;
  const pool = excludeText ? base.filter((tip) => tip.text !== excludeText) : base;
  const source = pool.length > 0 ? pool : base;
  const idx = Math.floor(Math.max(0, Math.min(0.999999, rng())) * source.length);
  return source[idx] ?? base[0]!;
}
