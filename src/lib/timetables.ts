/**
 * Official CISCE ICSE (Class X) and ISC (Class XII) Year 2027 Examination
 * Timetables and Instructions to Candidates, issued 10th November 2026.
 *
 * Pure data + date/filtering helpers kept UI-free so they can be unit-tested
 * deterministically and shared across the announcement modal, timetable pages,
 * and sitemap.
 */

export type TimetableSlug = 'icse-2027' | 'isc-2027';
export type TimetableBoard = 'ICSE' | 'ISC';

/**
 * Official CISCE 2027 timetable PDF links.
 * Swap these URLs to the Lambda Prep crawled Drive/viewer links once the
 * scheduled crawl uploads them into the Lambda Prep library.
 */
export const OFFICIAL_TIMETABLE_PDF_URLS: Record<TimetableSlug, string> = {
  'icse-2027':
    'https://cisce.org/wp-content/uploads/2026/11/ICSE-Year-2027-Examination-Timetable-and-Instructions-to-Candidates.pdf',
  'isc-2027':
    'https://cisce.org/wp-content/uploads/2026/11/ISC-Year-2027-Examination_Timetable-and-Instructions-to-Candidates.pdf',
};

/** Legacy key retained in user browsers (not cleared/invalidated). */
export const TIMETABLE_ANNOUNCEMENT_LEGACY_STORAGE_KEY = 'lambda-prep-timetables-2027-dismissed';
/** Fresh key so users receive the 2027 timetables announcement popup again. */
export const TIMETABLE_ANNOUNCEMENT_STORAGE_KEY = 'lambda-prep-timetables-2027-dismissed-v2';
/** Matching 7-day cookie backup for weekly timetable popup cadence. */
export const TIMETABLE_ANNOUNCEMENT_COOKIE_NAME = 'lp_tt_2027_dismissed_v2';
/** Re-show the 2027 timetables announcement popup once per week (7 days) after dismissal. */
export const TIMETABLE_ANNOUNCEMENT_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

export interface TimetableSubjectItem {
  /** Official subject / paper label as published by CISCE. */
  label: string;
  /**
   * Canonical subject name in Lambda Prep's subject registry (`src/lib/lambda-prep.ts`),
   * when available for this board. Clicking links opens the subject quick-links modal.
   */
  catalogueSubject?: string;
}

export interface TimetableSlot {
  /** Official writing start time (e.g. "10:15 a.m.", "9:00 a.m.", "2:00 p.m."). */
  startTime: string;
  /** Official reading time start (15 minutes prior to writing start time). */
  readingTime: string;
  /** Official hall seating deadline (30 minutes prior to writing start time). */
  reportingTime: string;
  /** Writing duration excluding the 15-minute reading period. */
  duration: string;
  /** Optional CISCE group heading (e.g. "Group III — Elective (Section A)"). */
  groupHeading?: string;
  /** Optional subject group note shown quietly after a single-subject paper. */
  groupNote?: string;
  /** Subjects / papers scheduled in this slot. */
  subjects: readonly TimetableSubjectItem[];
}

export interface TimetableEntry {
  id: string;
  /** ISO calendar date (YYYY-MM-DD) in India Standard Time. */
  isoDate: string;
  dayLabel: string;
  dateLabel: string;
  slots: readonly TimetableSlot[];
}

export interface InstructionItem {
  number?: string;
  text: string;
  subItems?: readonly string[];
}

export interface InstructionSection {
  id: string;
  title: string;
  intro?: string;
  defaultOpen?: boolean;
  items: readonly InstructionItem[];
}

export interface ExamTimetable {
  slug: TimetableSlug;
  board: TimetableBoard;
  grade: '10' | '12';
  classSlug: 'icse-10' | 'isc-12';
  title: string;
  shortTitle: string;
  officialHeading: string;
  examWindow: string;
  issuedDate: string;
  resultsWindow: string;
  officialPdfUrl: string;
  seoDescription: string;
  entries: readonly TimetableEntry[];
  importantTimetableNotes: readonly string[];
  instructionSections: readonly InstructionSection[];
}

export interface UpcomingExamInfo {
  entry: TimetableEntry;
  daysUntil: number;
  isToday: boolean;
  startTime: string;
  readingTime: string;
  reportingTime: string;
  duration: string;
  subjectSummary: string;
  primarySubjects: readonly TimetableSubjectItem[];
  catalogueSubjects: readonly TimetableSubjectItem[];
  totalSubjectsCount: number;
}

function slotIcse1015(
  duration: string,
  subjects: readonly TimetableSubjectItem[],
  opts?: { groupHeading?: string; groupNote?: string },
): TimetableSlot {
  return {
    startTime: '10:15 a.m.',
    readingTime: '10:00 a.m.',
    reportingTime: '9:45 a.m.',
    duration,
    ...(opts?.groupHeading ? { groupHeading: opts.groupHeading } : {}),
    ...(opts?.groupNote ? { groupNote: opts.groupNote } : {}),
    subjects,
  };
}

function slotIcse0900(
  duration: string,
  subjects: readonly TimetableSubjectItem[],
): TimetableSlot {
  return {
    startTime: '9:00 a.m.',
    readingTime: '8:45 a.m.',
    reportingTime: '8:30 a.m.',
    duration,
    subjects,
  };
}

function slotIsc1400(
  subjects: readonly TimetableSubjectItem[],
): TimetableSlot {
  return {
    startTime: '2:00 p.m.',
    readingTime: '1:45 p.m.',
    reportingTime: '1:30 p.m.',
    duration: '3 hrs.',
    subjects,
  };
}

function slotIsc0900(
  subjects: readonly TimetableSubjectItem[],
): TimetableSlot {
  return {
    startTime: '9:00 a.m.',
    readingTime: '8:45 a.m.',
    reportingTime: '8:30 a.m.',
    duration: '3 hrs.',
    subjects,
  };
}

export const ICSE_2027_TIMETABLE: ExamTimetable = {
  slug: 'icse-2027',
  board: 'ICSE',
  grade: '10',
  classSlug: 'icse-10',
  title: 'ICSE 2027 Examination Timetable',
  shortTitle: 'ICSE 2027',
  officialHeading: 'Indian Certificate of Secondary Education (ICSE – Class X) Year 2027 Examination',
  examWindow: '15 Feb – 31 Mar 2027',
  issuedDate: '10 November 2026',
  resultsWindow: 'April / May 2027',
  officialPdfUrl: OFFICIAL_TIMETABLE_PDF_URLS['icse-2027'],
  seoDescription:
    'Official CISCE ICSE Class 10 Year 2027 Examination Timetable (15 Feb – 31 Mar 2027) with subject-wise dates, timings, durations, candidate instructions, and study resources.',
  entries: [
    {
      id: 'icse-2027-02-15',
      isoDate: '2027-02-15',
      dayLabel: 'Monday',
      dateLabel: 'Feb 15, 2027',
      slots: [
        slotIcse1015('2 hrs.', [
          { label: 'English Language – ENGLISH Paper 1', catalogueSubject: 'English Language' },
        ]),
      ],
    },
    {
      id: 'icse-2027-02-16',
      isoDate: '2027-02-16',
      dayLabel: 'Tuesday',
      dateLabel: 'Feb 16, 2027',
      slots: [
        slotIcse0900('3 hrs.', [{ label: 'Art Paper 4 (Applied Art)' }]),
      ],
    },
    {
      id: 'icse-2027-02-18',
      isoDate: '2027-02-18',
      dayLabel: 'Thursday',
      dateLabel: 'Feb 18, 2027',
      slots: [
        slotIcse1015('2 hrs.', [
          { label: 'Literature in English – ENGLISH Paper 2', catalogueSubject: 'Literature in English' },
        ]),
      ],
    },
    {
      id: 'icse-2027-02-22',
      isoDate: '2027-02-22',
      dayLabel: 'Monday',
      dateLabel: 'Feb 22, 2027',
      slots: [
        slotIcse1015('3 hrs.', [
          { label: 'Mathematics', catalogueSubject: 'Mathematics' },
        ]),
      ],
    },
    {
      id: 'icse-2027-02-23',
      isoDate: '2027-02-23',
      dayLabel: 'Tuesday',
      dateLabel: 'Feb 23, 2027',
      slots: [
        slotIcse0900('3 hrs.', [{ label: 'Art Paper 1 (Still Life)' }]),
      ],
    },
    {
      id: 'icse-2027-02-24',
      isoDate: '2027-02-24',
      dayLabel: 'Wednesday',
      dateLabel: 'Feb 24, 2027',
      slots: [
        slotIcse1015(
          '2 hrs.',
          [
            { label: 'Robotics & Artificial Intelligence' },
            { label: 'Assistant Beauty Therapist' },
            { label: 'Assistant Hairstylist' },
            { label: 'Basic Data Entry Operator' },
            { label: 'Dietetic Aide' },
            { label: 'Cashier' },
            { label: 'Early Years Physical Activity Facilitator' },
            { label: 'Auto Service Technician' },
          ],
          { groupHeading: 'Group III – Elective (Section B)' },
        ),
      ],
    },
    {
      id: 'icse-2027-02-26',
      isoDate: '2027-02-26',
      dayLabel: 'Friday',
      dateLabel: 'Feb 26, 2027',
      slots: [
        slotIcse1015('2 hrs.', [
          { label: 'History & Civics – H.C.G. Paper 1', catalogueSubject: 'History & Civics' },
        ]),
      ],
    },
    {
      id: 'icse-2027-03-01',
      isoDate: '2027-03-01',
      dayLabel: 'Monday',
      dateLabel: 'Mar 1, 2027',
      slots: [
        slotIcse1015('2 hrs.', [
          { label: 'Geography – H.C.G. Paper 2', catalogueSubject: 'Geography' },
        ]),
      ],
    },
    {
      id: 'icse-2027-03-02',
      isoDate: '2027-03-02',
      dayLabel: 'Tuesday',
      dateLabel: 'Mar 2, 2027',
      slots: [
        slotIcse0900('3 hrs.', [{ label: 'Art Paper 2 (Nature Drawing / Painting)' }]),
      ],
    },
    {
      id: 'icse-2027-03-04',
      isoDate: '2027-03-04',
      dayLabel: 'Thursday',
      dateLabel: 'Mar 4, 2027',
      slots: [
        slotIcse1015('3 hrs.', [
          { label: 'Hindi', catalogueSubject: 'Hindi' },
        ]),
      ],
    },
    {
      id: 'icse-2027-03-08',
      isoDate: '2027-03-08',
      dayLabel: 'Monday',
      dateLabel: 'Mar 8, 2027',
      slots: [
        slotIcse1015('2 hrs.', [
          { label: 'Physics – SCIENCE Paper 1', catalogueSubject: 'Physics' },
        ]),
      ],
    },
    {
      id: 'icse-2027-03-12',
      isoDate: '2027-03-12',
      dayLabel: 'Friday',
      dateLabel: 'Mar 12, 2027',
      slots: [
        slotIcse1015('2 hrs.', [
          { label: 'Chemistry – SCIENCE Paper 2', catalogueSubject: 'Chemistry' },
        ]),
      ],
    },
    {
      id: 'icse-2027-03-15',
      isoDate: '2027-03-15',
      dayLabel: 'Monday',
      dateLabel: 'Mar 15, 2027',
      slots: [
        slotIcse1015('2 hrs.', [
          { label: 'Biology – SCIENCE Paper 3', catalogueSubject: 'Biology' },
        ]),
      ],
    },
    {
      id: 'icse-2027-03-16',
      isoDate: '2027-03-16',
      dayLabel: 'Tuesday',
      dateLabel: 'Mar 16, 2027',
      slots: [
        slotIcse0900('3 hrs.', [{ label: 'Art Paper 3 (Original Composition)' }]),
      ],
    },
    {
      id: 'icse-2027-03-17',
      isoDate: '2027-03-17',
      dayLabel: 'Wednesday',
      dateLabel: 'Mar 17, 2027',
      slots: [
        slotIcse1015(
          '2 hrs.',
          [
            { label: 'Carnatic Music' },
            { label: 'Commercial Applications', catalogueSubject: 'Commercial Applications' },
            { label: 'Computer Applications', catalogueSubject: 'Computer Applications' },
            { label: 'Cookery' },
            { label: 'Drama' },
            { label: 'Economic Applications', catalogueSubject: 'Economic Applications' },
            { label: 'Environmental Applications' },
            { label: 'Fashion Designing' },
            { label: 'French' },
            { label: 'German' },
            { label: 'Hindustani Music' },
            { label: 'Home Science' },
            { label: 'Hospitality Management' },
            { label: 'Indian Dance' },
            { label: 'Mass Media & Communication' },
            { label: 'Physical Education' },
            { label: 'Spanish' },
            { label: 'Western Music' },
            { label: 'Yoga' },
          ],
          { groupHeading: 'Group III – Elective (Section A)' },
        ),
        slotIcse1015('3 hrs.', [{ label: 'Technical Drawing Applications' }]),
      ],
    },
    {
      id: 'icse-2027-03-19',
      isoDate: '2027-03-19',
      dayLabel: 'Friday',
      dateLabel: 'Mar 19, 2027',
      slots: [
        slotIcse1015('3 hrs.', [
          { label: 'Ao-Naga' },
          { label: 'Assamese' },
          { label: 'Bengali' },
          { label: 'Bhasha Indonesia' },
          { label: 'Dzongkha' },
          { label: 'Garo' },
          { label: 'Gujarati' },
          { label: 'Kannada' },
          { label: 'Khasi' },
          { label: 'Lepcha' },
          { label: 'Mizo' },
          { label: 'Malayalam' },
          { label: 'Marathi' },
          { label: 'Nepali' },
          { label: 'Odia' },
          { label: 'Punjabi' },
          { label: 'Sanskrit' },
          { label: 'Tamil' },
          { label: 'Tangkhul' },
          { label: 'Telugu' },
          { label: 'Urdu' },
          { label: 'Arabic' },
          { label: 'Chinese' },
          { label: 'French' },
          { label: 'German' },
          { label: 'Modern Armenian' },
          { label: 'Portuguese' },
          { label: 'Spanish' },
          { label: 'Thai' },
          { label: 'Tibetan' },
        ]),
      ],
    },
    {
      id: 'icse-2027-03-25',
      isoDate: '2027-03-25',
      dayLabel: 'Thursday',
      dateLabel: 'Mar 25, 2027',
      slots: [
        slotIcse1015('2 hrs.', [
          { label: 'Environmental Science (Group II Elective)' },
        ]),
      ],
    },
    {
      id: 'icse-2027-03-29',
      isoDate: '2027-03-29',
      dayLabel: 'Monday',
      dateLabel: 'Mar 29, 2027',
      slots: [
        slotIcse1015('2 hrs.', [
          { label: 'Commercial Studies (Group II Elective)', catalogueSubject: 'Commercial Studies' },
        ]),
      ],
    },
    {
      id: 'icse-2027-03-31',
      isoDate: '2027-03-31',
      dayLabel: 'Wednesday',
      dateLabel: 'Mar 31, 2027',
      slots: [
        slotIcse1015('2 hrs.', [
          { label: 'Economics (Group II Elective)' },
          { label: 'French, Sanskrit (Group II Elective)' },
        ]),
      ],
    },
  ],
  importantTimetableNotes: [
    'In addition to the duration indicated on the Timetable for writing the paper, 15 minutes time is given for reading the question paper.',
    'The reading time of the question papers for the examinations scheduled to begin at 10:15 a.m. will start at 10:00 a.m.',
    'The reading time of the question papers for the examinations scheduled to begin at 9:00 a.m. will start at 8:45 a.m.',
    'Candidates must be seated in the Examination Hall / Room by 9:45 a.m. for the examinations scheduled to begin at 10:15 a.m. and by 8:30 a.m. for the examinations scheduled to begin at 9:00 a.m.',
  ],
  instructionSections: [
    {
      id: 'directions',
      title: 'Directions to Candidates',
      defaultOpen: true,
      items: [
        {
          number: '1',
          text: 'Dress Code:',
          subItems: [
            'For candidates in Regular attendance at the school – School Uniform.',
            'For candidates Not in Regular attendance at the school – Preferably School Uniform or light-coloured clothes.',
          ],
        },
        {
          number: '2',
          text: 'Items that are Permitted to be carried inside the Examination Hall / Room:',
          subItems: [
            'Admission Card issued by CISCE.',
            'Stationery items: Pens of Blue/Black ink, pencils, scale, eraser, sharpener, coloured pencils, drawing instruments and art material in transparent pouch.',
          ],
        },
        {
          number: '3',
          text: 'Items that are not permitted to be carried inside the Examination Hall / Room:',
          subItems: [
            'Any textbook, photocopy of textual material, chits/slips of papers, memorandum or pocketbook, notes.',
            'AI-enabled Smart Glasses / AR Glasses / Bluetooth-enabled Spectacles / any AI assisted wearable devices.',
            'Smart watches, mobiles, wireless earbuds, earphones, microphones, Fitness/Health bands, cameras, any other wireless devices, or electronic devices that can be used for communication or accessing the internet.',
            'Smart Rings and Wearable Communication Devices.',
            'Scanner Pens, Reading Pens, Translation Pens, Smart Pens, Recording Pens, Camera Pens.',
            'Wallets, currency notes, handbags.',
            'Any sharp object or instrument which may be used as a weapon.',
          ],
        },
        {
          number: '4',
          text: 'Be seated in the Examination Hall / Room thirty minutes before the time fixed for the start of the Examination in the subject. Absolute punctuality is essential.',
        },
        {
          number: '5',
          text: 'You are not allowed to leave the Examination Hall / Room before the conclusion of the paper.',
        },
        {
          number: '6',
          text: 'If an Examination Question Paper for which you are not entered is handed to you, or if the questions indicate that a map or any other stationery should also have been given to you, bring it to the attention of the Chief / Assistant Supervising Examiner / Invigilator immediately.',
        },
        {
          number: '7',
          text: 'In addition to the time indicated in the timetable for writing the paper, 15 minutes time is given for reading the Question Paper.',
        },
        {
          number: '8',
          text: 'Do not write or scribble on the Question Paper or the Admission Card.',
        },
        {
          number: '9',
          text: 'Read carefully any general instructions that may be given on the first page of a Question Paper, e.g., regarding the number of printed pages, number of questions that should be attempted, etc.',
        },
        {
          number: '10',
          text: 'Break the seal of the Question Paper ONLY when permitted to do so.',
        },
        {
          number: '11',
          text: 'Read the questions very carefully. Time should not be wasted on writing information that is not asked for as no marks will be awarded for it.',
        },
        {
          number: '12',
          text: 'Do not spend excessive time on attempting just one or two questions to leave yourself with less time to answer the remaining questions.',
        },
        {
          number: '13',
          text: 'You are advised to answer only that number of questions as mentioned in the Question Paper.',
        },
        {
          number: '14',
          text: 'Write your Unique ID (Unique Identification Number), Index Number and Subject on the top-sheet of the Main Answer Booklet clearly in the space provided for it. This information should also be written on the front sheet of each continuation booklet used. If you are using loose maps, graph papers, etc. write this information on these also.',
        },
        {
          number: '15',
          text: 'All entries on the Answer Booklet should be made in Black / Blue ink ONLY.',
        },
        {
          number: '16',
          text: 'On the top-sheet of the Main Answer Booklet, you are required to put your signature in the space provided for the purpose. DO NOT scribble anywhere on the top-sheet of the Answer Booklet.',
        },
        {
          number: '17',
          text: 'Write on both sides of each sheet of the Answer Booklet unless the rubric of the question paper prohibits this. While writing in the answer booklet, leave a margin at both the right-hand and the left-hand edges. Begin the answer to each separate part of a question on a separate line.',
        },
        {
          number: '18',
          text: 'Write the number of the question clearly in the left-hand margin, at the beginning of each answer. Do not copy the question. Be careful to use the same system of numbering as that used in the Question Paper.',
        },
        {
          number: '19',
          text: 'Leave a line after answering each question.',
        },
        {
          number: '20',
          text: 'Candidates are advised to write answers neatly and legibly. You may use a Black / Blue ink pen for writing your answers, but pencils may be used only for diagrams. Bring mathematical and drawing instruments and colour pencils only for subjects for which they will be needed.',
        },
        {
          number: '21',
          text: 'The Continuation Booklets will be issued on request only after you have completed writing on all the pages of the Main Answer Booklet / Continuation Booklet already issued to you.',
        },
        {
          number: '22',
          text: 'Do all working, including rough work, on the same sheet as the rest of the answer.',
        },
        {
          number: '23',
          text: 'When the time allotted for writing the Examination has concluded, arrange your answer scripts in a SEQUENTIAL ORDER, THE FIRST PAGE AT THE TOP, etc. See that the Main Answer Booklet / Continuation Booklet / Graph / Map have your correct UID (Unique Identification Number), Index Number and Subject Paper written on them. Attach all Continuation Booklets issued, used or unused by you, to the main answer booklet. Fasten them together at the left-hand top corner and hand them over unfolded.',
        },
      ],
    },
    {
      id: 'general-notices',
      title: 'General Announcements & Hall Surveillance',
      defaultOpen: false,
      items: [
        { number: '1', text: 'ICSE (Class X) Examination, Year 2027 results will be declared in the month of April / May 2027.' },
        { number: '2', text: 'The result will NOT be available from the office of CISCE.' },
        { number: '3', text: 'The results will be made available on the official website of the CISCE (https://cisce.org/).' },
        { number: '4', text: 'The Heads of Examination Centre Schools are advised to take all necessary steps to ensure that the directions provided are brought to the notice of all candidates under Examination.' },
        { number: '5', text: 'All candidates appearing for the Examination, along with the Examination Functionaries present in the Examination Hall/Room, will be under CCTV camera surveillance during the Examination.' },
        { number: '6', text: 'Heads of Examination Centre Schools may frisk candidates to ensure that they are not in possession of items not permitted to be carried to the Examination Hall/Room.' },
      ],
    },
    {
      id: 'unfair-means',
      title: 'Use of Unfair Means',
      defaultOpen: false,
      items: [
        {
          number: '1',
          text: 'If the Awarding Committee is satisfied that a candidate has made arrangements to obtain unfair help in connection with the Question Papers from any person connected with the Examination Centre or any agency within or outside the Examination Centre, the candidate is liable to have their results in the Examination as a whole cancelled.',
        },
        {
          number: '2',
          text: 'Candidates detected in providing or obtaining, or attempting to provide or obtain, unfair assistance or any dishonesty relating to the examination will be reported to the Chief Executive and Secretary of CISCE and may be expelled forthwith and refused admission to subsequent examination papers. Supervisory staff shall confiscate suspected scripts and send them with evidence and candidate explanations (or a recorded refusal attested by supervisory staff) to CISCE without delay.',
        },
        {
          number: '3',
          text: 'Candidates involved in bringing in or taking out Answer Sheets, substituting/replacing answer scripts, bringing in or using electronic/wireless communication devices (smart watches, mobiles, earphones, cameras, etc.), or bringing in/using textbooks, photocopies, chits, pocketbooks, or notes shall be reported to the Chief Executive and Secretary of CISCE and their results in the Examination as a whole will be cancelled.',
        },
        {
          number: '4',
          text: 'If it is subsequently discovered that candidate(s) copied from other answer scripts, gave opportunity to copy, or colluded with other candidate(s), their results in the paper/subject(s) concerned or in the examination as a whole will be cancelled.',
        },
        {
          number: '5',
          text: 'Candidate(s) detected approaching directly or indirectly an Examiner or any CISCE staff member to influence any Examination Result shall have their result in the Examination as a whole cancelled.',
        },
        {
          number: '6',
          text: 'Candidate(s) involved in disorderly conduct or causing disturbance in or near the Examination Hall/Room are liable to immediate expulsion and refusal of admission to subsequent Examination Papers.',
        },
        {
          number: '7',
          text: 'Candidates are not permitted to possess any book, memorandum, pocketbook, notes, paper, calculator, mobile phone, wireless device, or any weapon/sharp object in the examination hall (and must return any incorrect question paper immediately); disregarding these cautions risks cancellation of the entire examination result.',
        },
        {
          number: '8',
          text: 'Persons obtaining admission on false representation shall be expelled forthwith and reported to the Police; candidates involved in impersonation shall have their results in the Examination as a whole cancelled.',
        },
        {
          number: '9',
          text: 'Results of candidates detected/suspected of unfair means may be delayed considerably; candidates whose results are cancelled may be debarred from subsequent examinations, and where unfair means is established, they are not permitted to apply for Recheck in the concerned subject(s).',
        },
        {
          number: '10',
          text: 'Non-candidates committing offences under these Regulations may be handed over to the Police, and misconduct by teachers or institutional staff shall be reported to the Governing/Managing Body of the institution.',
        },
        {
          number: '11',
          text: 'Entries for subsequent Examinations may not be accepted from a school where any staff member has committed an offence under these Regulations.',
        },
        {
          number: '12',
          text: 'If widespread dishonest/unfair means is established at an Examination Centre, the Awarding Committee reserves the right to cancel the results of all candidates of that Centre in the concerned Paper(s) or the entire Examination.',
        },
        {
          number: '13',
          text: 'For cases of unfair means not covered by these Regulations, the Awarding Committee may impose penalties according to the nature of the offence.',
        },
      ],
    },
    {
      id: 'recheck-reevaluation',
      title: 'Answer Script Retention, Recheck & Re-evaluation',
      defaultOpen: false,
      items: [
        {
          number: 'Retention',
          text: 'CISCE will not retain answer scripts of candidates later than 60 days from the day of the declaration of results. The same shall be destroyed thereafter.',
        },
        {
          number: 'Recheck',
          text: 'Recheck of Answer Scripts is a paid online service available through the CISCE website (individual candidates) or CAREERS Portal (Heads of Schools). Applications must be received within FOUR days from the day of declaration of the ICSE Year 2027 Main Examination results.',
          subItems: [
            'Restricted strictly to checking whether all answers have been marked, whether marks were totalled and transferred correctly to the cover page, and whether attached Continuation Booklets are intact.',
            'Results of Recheck requests are notified and declared on https://cisce.org/.',
          ],
        },
        {
          number: 'Re-evaluation',
          text: 'Candidates unsatisfied with the Recheck result may apply ONLINE for Re-evaluation of only those rechecked subject(s)/paper(s) within THREE days from the date of declaration of the Recheck Results.',
          subItems: [
            'Paid online service per subject/paper; charges are non-refundable.',
            'Marks awarded on Re-evaluation by the subject expert, whether increased or decreased, are treated as FINAL.',
          ],
        },
      ],
    },
    {
      id: 'improvement-exam',
      title: 'Improvement Examination & Important Notes',
      defaultOpen: false,
      items: [
        {
          number: '1',
          text: 'Eligibility: All candidates who appear for the ICSE Year 2027 Main Examination (whether QUALIFIED, NOT QUALIFIED, or appearing via Supplementary Examination in 2027) are eligible to appear for the Improvement Examination in the same year. Candidates declared ABSENT are not eligible.',
        },
        {
          number: '2',
          text: 'Maximum THREE subjects permitted from those enrolled in the ICSE 2027 Main Examination. Candidates must compulsorily appear for the Theory Paper (for multi-paper subjects like English, Science, or History, Civics & Geography, candidates may choose one or more papers). Project work marks from the Main Examination are carried forward (or may be submitted if previously absent).',
        },
        {
          number: '3',
          text: 'Heads of Schools register candidates ONLINE for the Improvement Examination once registration dates are announced.',
        },
        {
          number: 'Note 1',
          text: 'Regular candidates who do not qualify in the ICSE Year 2027 Examination may reappear in Year 2028 (but not thereafter) without further attendance at an affiliated school, taking all subjects registered for ICSE 2027.',
        },
        {
          number: 'Note 2',
          text: 'Candidates who qualify in ICSE Year 2027 may appear for a Supplementary Examination in one or more previously opted subjects in Year 2028. Entries for re-appearing in Year 2028 are submitted ONLINE during August and September 2027 through Heads of Schools.',
        },
      ],
    },
  ],
};

export const ISC_2027_TIMETABLE: ExamTimetable = {
  slug: 'isc-2027',
  board: 'ISC',
  grade: '12',
  classSlug: 'isc-12',
  title: 'ISC 2027 Examination Timetable',
  shortTitle: 'ISC 2027',
  officialHeading: 'Indian School Certificate (ISC – Class XII) Year 2027 Examination',
  examWindow: '9 Feb – 8 Apr 2027',
  issuedDate: '10 November 2026',
  resultsWindow: 'April / May 2027',
  officialPdfUrl: OFFICIAL_TIMETABLE_PDF_URLS['isc-2027'],
  seoDescription:
    'Official CISCE ISC Class 12 Year 2027 Examination Timetable (9 Feb – 8 Apr 2027) with subject-wise dates, timings, calculator rules, candidate instructions, and study resources.',
  entries: [
    {
      id: 'isc-2027-02-09',
      isoDate: '2027-02-09',
      dayLabel: 'Tuesday',
      dateLabel: 'Feb 9, 2027',
      slots: [
        slotIsc1400([
          { label: 'Environmental Science', catalogueSubject: 'Environmental Science' },
          { label: 'Western Music – Paper 1 (Theory)' },
        ]),
      ],
    },
    {
      id: 'isc-2027-02-10',
      isoDate: '2027-02-10',
      dayLabel: 'Wednesday',
      dateLabel: 'Feb 10, 2027',
      slots: [
        slotIsc1400([
          { label: 'English Paper 1 (English Language)', catalogueSubject: 'English Language' },
          { label: 'Modern English – Paper 1 (English Language)', catalogueSubject: 'English Language' },
        ]),
      ],
    },
    {
      id: 'isc-2027-02-12',
      isoDate: '2027-02-12',
      dayLabel: 'Friday',
      dateLabel: 'Feb 12, 2027',
      slots: [
        slotIsc1400([
          { label: 'Applied Mathematics' },
          { label: 'Robotics – Paper 1 (Theory)' },
          { label: 'Geometrical and Building Drawing' },
          { label: 'Biotechnology' },
        ]),
      ],
    },
    {
      id: 'isc-2027-02-13',
      isoDate: '2027-02-13',
      dayLabel: 'Saturday',
      dateLabel: 'Feb 13, 2027',
      slots: [
        slotIsc0900([{ label: 'Art Paper 1 (Drawing or Painting from Still Life)' }]),
      ],
    },
    {
      id: 'isc-2027-02-15',
      isoDate: '2027-02-15',
      dayLabel: 'Monday',
      dateLabel: 'Feb 15, 2027',
      slots: [
        slotIsc1400([
          { label: 'English – Paper 2 (Literature in English)', catalogueSubject: 'Literature in English' },
        ]),
      ],
    },
    {
      id: 'isc-2027-02-16',
      isoDate: '2027-02-16',
      dayLabel: 'Tuesday',
      dateLabel: 'Feb 16, 2027',
      slots: [
        slotIsc1400([
          { label: 'Modern English – Paper 2 (Literature in English)', catalogueSubject: 'Literature in English' },
        ]),
      ],
    },
    {
      id: 'isc-2027-02-18',
      isoDate: '2027-02-18',
      dayLabel: 'Thursday',
      dateLabel: 'Feb 18, 2027',
      slots: [
        slotIsc1400([
          { label: 'Economics', catalogueSubject: 'Economics' },
        ]),
      ],
    },
    {
      id: 'isc-2027-02-22',
      isoDate: '2027-02-22',
      dayLabel: 'Monday',
      dateLabel: 'Feb 22, 2027',
      slots: [
        slotIsc1400([
          { label: 'Bengali' },
          { label: 'Gujarati' },
          { label: 'Hindi', catalogueSubject: 'Hindi' },
          { label: 'Khasi' },
          { label: 'Mizo' },
          { label: 'Malayalam' },
          { label: 'Nepali' },
          { label: 'Odia' },
          { label: 'Punjabi' },
          { label: 'Tamil' },
          { label: 'Telugu' },
          { label: 'Urdu' },
          { label: 'Dzongkha' },
          { label: 'Lepcha' },
          { label: 'Chinese' },
          { label: 'Modern Armenian' },
          { label: 'Tibetan' },
          { label: 'Arabic' },
          { label: 'Sanskrit' },
          { label: 'German' },
        ]),
      ],
    },
    {
      id: 'isc-2027-02-24',
      isoDate: '2027-02-24',
      dayLabel: 'Wednesday',
      dateLabel: 'Feb 24, 2027',
      slots: [
        slotIsc1400([
          { label: 'Chemistry – Paper 1 (Theory)', catalogueSubject: 'Chemistry' },
        ]),
      ],
    },
    {
      id: 'isc-2027-02-26',
      isoDate: '2027-02-26',
      dayLabel: 'Friday',
      dateLabel: 'Feb 26, 2027',
      slots: [
        slotIsc1400([
          { label: 'Accountancy', catalogueSubject: 'Accountancy' },
        ]),
      ],
    },
    {
      id: 'isc-2027-02-27',
      isoDate: '2027-02-27',
      dayLabel: 'Saturday',
      dateLabel: 'Feb 27, 2027',
      slots: [
        slotIsc0900([{ label: 'Art Paper 2 (Drawing or Painting from Nature)' }]),
      ],
    },
    {
      id: 'isc-2027-03-01',
      isoDate: '2027-03-01',
      dayLabel: 'Monday',
      dateLabel: 'Mar 1, 2027',
      slots: [
        slotIsc1400([
          { label: 'Mathematics', catalogueSubject: 'Mathematics' },
        ]),
      ],
    },
    {
      id: 'isc-2027-03-03',
      isoDate: '2027-03-03',
      dayLabel: 'Wednesday',
      dateLabel: 'Mar 3, 2027',
      slots: [
        slotIsc1400([{ label: 'Physical Education' }]),
      ],
    },
    {
      id: 'isc-2027-03-04',
      isoDate: '2027-03-04',
      dayLabel: 'Thursday',
      dateLabel: 'Mar 4, 2027',
      slots: [
        slotIsc1400([
          { label: 'Home Science – Paper 1 (Theory)', catalogueSubject: 'Home Science' },
          { label: 'Indian Music – Hindustani – Paper 1 (Theory)' },
        ]),
      ],
    },
    {
      id: 'isc-2027-03-08',
      isoDate: '2027-03-08',
      dayLabel: 'Monday',
      dateLabel: 'Mar 8, 2027',
      slots: [
        slotIsc1400([
          { label: 'Physics – Paper 1 (Theory)', catalogueSubject: 'Physics' },
        ]),
      ],
    },
    {
      id: 'isc-2027-03-09',
      isoDate: '2027-03-09',
      dayLabel: 'Tuesday',
      dateLabel: 'Mar 9, 2027',
      slots: [
        slotIsc1400([{ label: 'Mass Media & Communication' }]),
      ],
    },
    {
      id: 'isc-2027-03-11',
      isoDate: '2027-03-11',
      dayLabel: 'Thursday',
      dateLabel: 'Mar 11, 2027',
      slots: [
        slotIsc1400([
          { label: 'Business Studies', catalogueSubject: 'Business Studies' },
        ]),
      ],
    },
    {
      id: 'isc-2027-03-12',
      isoDate: '2027-03-12',
      dayLabel: 'Friday',
      dateLabel: 'Mar 12, 2027',
      slots: [
        slotIsc1400([
          { label: 'Geography', catalogueSubject: 'Geography' },
        ]),
      ],
    },
    {
      id: 'isc-2027-03-13',
      isoDate: '2027-03-13',
      dayLabel: 'Saturday',
      dateLabel: 'Mar 13, 2027',
      slots: [
        slotIsc0900([{ label: 'Art Paper 4 (Original Imaginative Composition in Colour)' }]),
      ],
    },
    {
      id: 'isc-2027-03-15',
      isoDate: '2027-03-15',
      dayLabel: 'Monday',
      dateLabel: 'Mar 15, 2027',
      slots: [
        slotIsc1400([
          { label: 'Biology – Paper 1 (Theory)', catalogueSubject: 'Biology' },
        ]),
      ],
    },
    {
      id: 'isc-2027-03-17',
      isoDate: '2027-03-17',
      dayLabel: 'Wednesday',
      dateLabel: 'Mar 17, 2027',
      slots: [
        slotIsc1400([
          { label: 'Computer Science – Paper 1 (Theory)', catalogueSubject: 'Computer Science' },
        ]),
      ],
    },
    {
      id: 'isc-2027-03-19',
      isoDate: '2027-03-19',
      dayLabel: 'Friday',
      dateLabel: 'Mar 19, 2027',
      slots: [
        slotIsc1400([
          { label: 'History', catalogueSubject: 'History' },
        ]),
      ],
    },
    {
      id: 'isc-2027-03-20',
      isoDate: '2027-03-20',
      dayLabel: 'Saturday',
      dateLabel: 'Mar 20, 2027',
      slots: [
        slotIsc0900([{ label: "Art Paper 5 (Crafts 'A')" }]),
      ],
    },
    {
      id: 'isc-2027-03-24',
      isoDate: '2027-03-24',
      dayLabel: 'Wednesday',
      dateLabel: 'Mar 24, 2027',
      slots: [
        slotIsc0900([{ label: 'Art Paper 3 (Drawing or Painting of a Living Person)' }]),
      ],
    },
    {
      id: 'isc-2027-03-25',
      isoDate: '2027-03-25',
      dayLabel: 'Thursday',
      dateLabel: 'Mar 25, 2027',
      slots: [
        slotIsc1400([
          { label: 'Sociology', catalogueSubject: 'Sociology' },
        ]),
      ],
    },
    {
      id: 'isc-2027-03-29',
      isoDate: '2027-03-29',
      dayLabel: 'Monday',
      dateLabel: 'Mar 29, 2027',
      slots: [
        slotIsc1400([
          { label: 'Commerce', catalogueSubject: 'Commerce' },
        ]),
      ],
    },
    {
      id: 'isc-2027-03-31',
      isoDate: '2027-03-31',
      dayLabel: 'Wednesday',
      dateLabel: 'Mar 31, 2027',
      slots: [
        slotIsc1400([
          { label: 'Psychology', catalogueSubject: 'Psychology' },
        ]),
      ],
    },
    {
      id: 'isc-2027-04-02',
      isoDate: '2027-04-02',
      dayLabel: 'Friday',
      dateLabel: 'Apr 2, 2027',
      slots: [
        slotIsc1400([
          { label: 'Political Science', catalogueSubject: 'Political Science' },
        ]),
      ],
    },
    {
      id: 'isc-2027-04-03',
      isoDate: '2027-04-03',
      dayLabel: 'Saturday',
      dateLabel: 'Apr 3, 2027',
      slots: [
        slotIsc1400([
          { label: 'Fashion Designing – Paper 1 (Theory)' },
          { label: 'Geometrical and Mechanical Drawing' },
        ]),
      ],
    },
    {
      id: 'isc-2027-04-05',
      isoDate: '2027-04-05',
      dayLabel: 'Monday',
      dateLabel: 'Apr 5, 2027',
      slots: [
        slotIsc1400([
          { label: 'Artificial Intelligence – Paper 1 (Theory)' },
          { label: 'Hospitality Management' },
          { label: 'Electricity and Electronics' },
        ]),
      ],
    },
    {
      id: 'isc-2027-04-06',
      isoDate: '2027-04-06',
      dayLabel: 'Tuesday',
      dateLabel: 'Apr 6, 2027',
      slots: [
        slotIsc1400([{ label: 'Elective English' }]),
      ],
    },
    {
      id: 'isc-2027-04-08',
      isoDate: '2027-04-08',
      dayLabel: 'Thursday',
      dateLabel: 'Apr 8, 2027',
      slots: [
        slotIsc1400([{ label: 'Legal Studies' }]),
      ],
    },
  ],
  importantTimetableNotes: [
    'In addition to the time indicated on the timetable for writing the paper, 15 minutes time is given for reading the Question Paper.',
    'The Reading Time of the Question Paper for the Examinations scheduled to begin at 9:00 a.m. will start at 8:45 a.m.',
    'The Reading Time of the Question Paper for the Examinations scheduled to begin at 2:00 p.m. will start at 1:45 p.m.',
    'Candidates must be seated in the Examination Hall / Room by 8:30 a.m. for the Examinations scheduled to begin at 9:00 a.m. and by 1:30 p.m. for the Examinations scheduled to begin at 2:00 p.m.',
  ],
  instructionSections: [
    {
      id: 'directions',
      title: 'Directions to Candidates',
      defaultOpen: true,
      items: [
        {
          number: '1',
          text: 'Dress Code:',
          subItems: [
            'For candidates in Regular attendance at the School – School Uniform.',
            'For candidates Not in attendance at the School – Preferably School Uniform or light-coloured clothes.',
          ],
        },
        {
          number: '2',
          text: 'Items that are permitted to be carried inside the Examination Hall / Room:',
          subItems: [
            'Admission Card issued by CISCE.',
            'Stationery items: Blue/Black pens, pencils, scale, eraser, sharpener, coloured pencils, drawing instruments.',
            'Calculator as per the specifications given at Sl. No. 21 below (Casio fx-82 MS or similar non-programmable scientific / basic calculator).',
          ],
        },
        {
          number: '3',
          text: 'Items that are not permitted to be carried inside the Examination Hall / Room:',
          subItems: [
            'Any textbook, photocopy of textual material, chits/slips of papers, memorandum or pocketbook, notes.',
            'AI-enabled Smart Glasses / AR Glasses / Bluetooth-enabled Spectacles / any AI assisted wearable devices.',
            'Smart watches, mobiles, wireless earbuds, earphones, microphones, Fitness/Health bands, cameras, any other wireless devices, or electronic devices that can be used for communication or accessing the internet.',
            'Smart Rings and Wearable Communication Devices.',
            'Scanner Pens, Reading Pens, Translation Pens, Smart Pens, Recording Pens, Camera Pens.',
            'Wallets, currency notes, handbags.',
            'Any sharp object or instrument which may be used as a weapon.',
          ],
        },
        {
          number: '4',
          text: 'Be seated in the Examination Hall / Room thirty minutes before the time fixed for the start of the Examination in the subject. Absolute punctuality is essential.',
        },
        {
          number: '5',
          text: 'You are not allowed to leave the Examination Hall / Room before the conclusion of the paper.',
        },
        {
          number: '6',
          text: 'If an Examination Question Paper for which you are not entered is handed to you, or if the questions indicate that a map or any other stationery should also have been given to you, bring it to the attention of the Chief / Assistant Supervising Examiner or the Invigilator immediately.',
        },
        {
          number: '7',
          text: 'In addition to the time indicated in the timetable for writing the paper, 15 minutes time is given for reading the Question Paper.',
        },
        {
          number: '8',
          text: 'Read carefully any general direction that may be given on the first page of a Question Paper, e.g. regarding number of questions that should be attempted, etc.',
        },
        {
          number: '9',
          text: 'Break the seal of the Question Paper ONLY when permitted to do so.',
        },
        {
          number: '10',
          text: 'Read the questions thoroughly. Time should not be wasted on writing information that is not asked for as no marks will be awarded for it.',
        },
        {
          number: '11',
          text: 'You are advised to answer only that number of questions as mentioned in the Question Paper.',
        },
        {
          number: '12',
          text: 'Write your Unique ID (Unique Identification Number), Index Number and Subject on the top-sheet of the Main Answer Booklet clearly in the space provided for it. This information should also be written on the front sheet of each Continuation Booklet used. If you are using loose maps, graph papers, etc. write this information on these also.',
        },
        {
          number: '13',
          text: 'All entries on the Answer Booklet should be made in Black / Blue ink ONLY.',
        },
        {
          number: '14',
          text: 'On the top-sheet of the Main Answer Booklet, you are required to place your signature in the space provided for the purpose. DO NOT scribble anywhere on the top-sheet of the Answer Booklet.',
        },
        {
          number: '15',
          text: 'Do not write or scribble on the Admission Card or the Question Paper.',
        },
        {
          number: '16',
          text: 'Do all working, including rough work, on the same sheet as the rest of the answer.',
        },
        {
          number: '17',
          text: 'Write on both sides of each sheet of the Answer Booklet unless the rubric of the Question Paper prohibits this. While writing in the Answer Booklet, leave a margin at both the right-hand and the left-hand edges. Begin the answer to each subpart of a question on a separate line.',
        },
        {
          number: '18',
          text: 'Write the number of the question clearly in the left-hand margin, at the beginning of each answer. Do not copy the question. Be careful to use the same system of numbering as that in the Question Paper.',
        },
        {
          number: '19',
          text: 'Leave a line after the answer to each question.',
        },
        {
          number: '20',
          text: 'Candidates are advised to write their answers neatly and legibly. You may use a Black / Blue ink pen for writing your answers, but pencils may be used only for diagrams. Bring mathematical and drawing instruments and colour pencils only for subjects for which they will be needed.',
        },
        {
          number: '21',
          text: 'You are permitted to use Casio fx-82 MS (Scientific Calculator) / calculators of other makes with similar functions / calculators with only basic functions. Use of any calculator with features for retrieval of information during Examination is not permitted.',
        },
        {
          number: '22',
          text: 'Do not spend excessive time on attempting just one or two questions to leave yourself with less time to answer the remaining questions.',
        },
        {
          number: '23',
          text: 'The Continuation Booklets will be issued on request only after you have completed writing on all the pages of the Main Answer Booklet / Continuation Booklet already issued to you.',
        },
        {
          number: '24',
          text: 'When the time allotted for writing the examination has concluded, arrange your answer scripts in SEQUENTIAL ORDER, THE FIRST PAGE AT THE TOP, etc. See that the main answer booklet / continuation sheets / graphs / maps have your correct Unique ID (Unique Identification Number), Index Number and Subject written on them. Attach all continuation booklets issued, used or unused by you, to the main answer booklet. Fasten them together at the left-hand top corner and hand them over unfolded.',
        },
      ],
    },
    {
      id: 'general-notices',
      title: 'General Announcements & Hall Surveillance',
      defaultOpen: false,
      items: [
        { number: '1', text: 'The ISC (Class XII) Examination Year 2027 results will be declared in the month of April / May 2027.' },
        { number: '2', text: 'The results will NOT be available from the office of CISCE.' },
        { number: '3', text: 'The results will be made available on the official website of the CISCE (https://cisce.org/).' },
        { number: '4', text: 'Heads of Schools and Heads of Examination Centre Schools are advised to ensure that students are trained to follow these directions and brought to the notice of all candidates under Examination.' },
        { number: '5', text: 'Candidates appearing for the Examination, along with the examination functionaries present in the Examination Hall/Room, will be under CCTV camera surveillance during the examination.' },
        { number: '6', text: 'Heads of Examination Centre Schools may frisk candidates to ensure that they are not in possession of items not permitted to be carried to the Examination Hall/Room.' },
      ],
    },
    {
      id: 'unfair-means',
      title: 'Use of Unfair Means',
      intro: 'An extract from the ISC Year 2027 Regulations and Syllabuses.',
      defaultOpen: false,
      items: [
        {
          number: '1',
          text: 'If the Awarding Committee is satisfied that a candidate has made arrangements to obtain unfair help in connection with the Question Papers from any person connected with the Examination Centre or any agency within or outside the Examination Centre, the candidate is liable to have their results in the Examination as a whole cancelled.',
        },
        {
          number: '2',
          text: 'Candidates detected in giving or obtaining, or attempting to give or obtain unfair assistance or any dishonesty relating to the Examination will be reported to the Chief Executive and Secretary of CISCE and may be expelled forthwith and refused admission to subsequent Examination Papers. Supervisory staff shall confiscate suspected scripts and send them with evidence and candidate explanations (or recorded refusal attested by supervisory staff) to CISCE without delay.',
        },
        {
          number: '3',
          text: 'Candidates found involved in bringing in or taking out Answer Sheets, substituting/replacing answer scripts during or after the examination, or seeking assistance from digital devices such as mobile phones or smart watches shall be reported to the Chief Executive and Secretary of CISCE and their results in the examination as a whole will be cancelled.',
        },
        {
          number: '4',
          text: 'If it is subsequently discovered that candidate(s) copied from another candidate’s answer script, gave opportunity to copy, or colluded with other candidate(s), their results in the paper/subject(s) concerned or in the examination as a whole will be cancelled.',
        },
        {
          number: '5',
          text: 'A candidate detected approaching directly or indirectly an Examiner or any member of CISCE staff with the objective of influencing any candidate’s examination result shall have their result in the examination as a whole cancelled.',
        },
        {
          number: '6',
          text: 'Candidates involved in disorderly conduct or causing disturbance in or near the Examination Hall/Room are liable to immediate expulsion and refusal of admission for subsequent examination papers.',
        },
        {
          number: '7',
          text: 'Candidates are not permitted to possess textbooks, photocopies, chits, pocketbooks, notes, smart watches, mobile phones, earphones, wireless devices, cameras, wallets, currency notes, handbags, pouches, or any sharp object/weapon in the Examination Hall/Room (and must return any incorrect question paper immediately); disregarding these cautions risks cancellation of the examination as a whole.',
        },
        {
          number: '8',
          text: 'Persons obtaining admission on false representation/identification shall be expelled forthwith and reported to the Police; candidates involved in impersonation shall have their results in the examination as a whole cancelled.',
        },
        {
          number: '9',
          text: 'Results of candidates detected/suspected of unfair means may be delayed considerably; candidates whose results are cancelled may be debarred from any subsequent examination, and where dishonest means is established, they are not permitted to apply for Recheck in the concerned subject(s).',
        },
        {
          number: '10',
          text: 'Non-candidates committing offences under these Regulations may be handed over to the Police, and misconduct by teachers or institutional staff shall be reported to the Governing/Managing Body of the institution.',
        },
        {
          number: '11',
          text: 'Entries for subsequent examinations may not be accepted from a school where any staff member has committed an offence under these Regulations.',
        },
        {
          number: '12',
          text: 'If widespread dishonest means is established at an Examination Centre, the Awarding Committee reserves the right to cancel the results of all candidates of that centre in the concerned paper(s) or the entire examination as a whole.',
        },
        {
          number: '13',
          text: 'For cases of unfair means not covered by these Regulations, the Awarding Committee may impose penalties according to the nature of the offence.',
        },
      ],
    },
    {
      id: 'recheck-reevaluation',
      title: 'Answer Script Retention, Recheck & Re-evaluation',
      defaultOpen: false,
      items: [
        {
          number: 'Retention',
          text: 'CISCE will not retain answer scripts of the candidates later than 60 days from the day of the declaration of results. The same shall be destroyed thereafter.',
        },
        {
          number: 'Recheck',
          text: 'Recheck of Answer Scripts is a paid online service via CISCE’s website (candidates) or CAREERS Portal (Heads of Schools). Requests must be received within FOUR days from the day of declaration of the ISC Year 2027 Main Examination results.',
          subItems: [
            'Restricted strictly to checking whether all answers have been marked, whether marks were totalled and transferred correctly to the cover page, and whether attached Continuation Booklets are intact.',
            'Dates for declaration of Recheck results are notified in advance on https://cisce.org/.',
          ],
        },
        {
          number: 'Re-evaluation',
          text: 'Candidates unsatisfied with their Recheck Result may apply ONLINE for Re-evaluation of only those rechecked subject(s) within THREE days from the date of declaration of the Recheck Results.',
          subItems: [
            'Paid online service; charges are non-refundable.',
            'Marks awarded by the subject expert on Re-evaluation, whether increased or decreased, are considered FINAL.',
          ],
        },
      ],
    },
    {
      id: 'improvement-exam',
      title: 'Improvement Examination & Important Notes',
      defaultOpen: false,
      items: [
        {
          number: '1',
          text: 'Eligibility: Candidates who appear for the ISC Year 2027 Main Examination (whether QUALIFIED, NOT QUALIFIED, or Supplementary Examination recipients) are eligible for the same-year Improvement Examination. Candidates declared ABSENT are not eligible.',
        },
        {
          number: '2',
          text: 'Maximum THREE subjects permitted from those enrolled in the Main Examination. Candidates must compulsorily appear for the Theory Paper. Practical / Project work marks awarded in the Main Examination are carried forward (or may be submitted/appeared for if previously absent).',
        },
        {
          number: '3',
          text: 'Heads of Schools will register candidates ONLINE for the Improvement Examination once registration dates are communicated.',
        },
        {
          number: 'Note 1',
          text: 'Regular candidates who do not qualify in ISC Year 2027 may reappear in Year 2028 (but not thereafter) without further attendance at an affiliated school, taking all subjects registered for ISC 2027.',
        },
        {
          number: 'Note 2',
          text: 'Candidates who qualify in ISC Year 2027 may appear for a Supplementary Examination in one or more previously opted subjects in Year 2028. Entries for re-appearing in Year 2028 are submitted ONLINE during August and September 2027 through Heads of Schools.',
        },
      ],
    },
  ],
};

export const TIMETABLES: readonly ExamTimetable[] = [ICSE_2027_TIMETABLE, ISC_2027_TIMETABLE];

export function getTimetableBySlug(slug: string): ExamTimetable | null {
  if (slug === 'icse-2027') return ICSE_2027_TIMETABLE;
  if (slug === 'isc-2027') return ISC_2027_TIMETABLE;
  return null;
}

/**
 * Formats a JS Date into an India Standard Time (UTC+05:30) YYYY-MM-DD calendar date.
 * Pure math (no Intl timezone quirks) so tests and SSR produce identical results everywhere.
 */
export function toIstIsoDate(date: Date): string {
  const istMs = date.getTime() + 330 * 60_000;
  const ist = new Date(istMs);
  const year = ist.getUTCFullYear();
  const month = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const day = String(ist.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isoDateToUtcDayNumber(isoDate: string): number {
  const parts = isoDate.split('-').map(Number);
  const year = parts[0] ?? 1970;
  const month = parts[1] ?? 1;
  const day = parts[2] ?? 1;
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

/**
 * Parses a CISCE slot startTime string (e.g. `"10:15 a.m."`, `"9:00 a.m."`, `"2:00 p.m."`,
 * `"12:30 PM"`) into 24-hour `{ hour, minute }`. Returns `null` if unparseable.
 */
export function parseTimetableStartTime(
  startTime: string,
): { hour: number; minute: number } | null {
  const m = startTime.match(/(\d{1,2}):(\d{2})\s*(a\.?m\.?|p\.?m\.?)/i);
  if (!m) return null;
  let hour = Number(m[1]) % 12;
  if (/p/i.test(m[3]!)) hour += 12;
  const minute = Number(m[2]);
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || minute < 0 || minute > 59) {
    return null;
  }
  return { hour, minute };
}

/** Converts an exam date (`YYYY-MM-DD`) and CISCE startTime string into an IST epoch timestamp. */
export function parseExamStartEpochMs(isoDate: string, startTime: string): number {
  const parsed = parseTimetableStartTime(startTime);
  const hour = parsed?.hour ?? 10;
  const minute = parsed?.minute ?? 0;
  return Date.parse(
    `${isoDate}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+05:30`,
  );
}

/** Parses CISCE duration strings like `"2 hrs."`, `"3 hrs."`, or `"2 hrs. 30 min."` into minutes. */
export function parseExamDurationMinutes(duration: string): number {
  const hrMatch = duration.match(/(\d+)\s*h/i);
  const minMatch = duration.match(/(\d+)\s*m/i);
  const total = (hrMatch ? Number(hrMatch[1]) * 60 : 0) + (minMatch ? Number(minMatch[1]) : 0);
  return total > 0 ? total : 120;
}

/**
 * Picks the next upcoming exam date (including today in IST) from the timetable.
 * Returns `null` once the final exam date has passed.
 */
export function getUpcomingExam(
  timetable: ExamTimetable,
  now: Date = new Date(),
): UpcomingExamInfo | null {
  const todayIso = toIstIsoDate(now);
  const entry = timetable.entries.find((item) => item.isoDate >= todayIso);
  if (!entry) return null;

  const daysUntil = Math.max(0, isoDateToUtcDayNumber(entry.isoDate) - isoDateToUtcDayNumber(todayIso));
  const firstSlot = entry.slots[0];
  if (!firstSlot) return null;

  const allSubjects = entry.slots.flatMap((slot) => slot.subjects);
  const catalogueSubjects = allSubjects.filter((s) => Boolean(s.catalogueSubject));
  const primarySubjects = allSubjects.slice(0, 3);
  const extraCount = allSubjects.length - primarySubjects.length;
  const subjectSummary =
    extraCount > 0
      ? `${primarySubjects.map((s) => s.label).join(', ')} +${extraCount} more`
      : primarySubjects.map((s) => s.label).join(' · ');

  return {
    entry,
    daysUntil,
    isToday: daysUntil === 0,
    startTime: firstSlot.startTime,
    readingTime: firstSlot.readingTime,
    reportingTime: firstSlot.reportingTime,
    duration: firstSlot.duration,
    subjectSummary,
    primarySubjects,
    catalogueSubjects,
    totalSubjectsCount: allSubjects.length,
  };
}

/**
 * Filters timetable entries by free-text search (matches subject name, catalogue
 * subject, group heading, day, date, or time) and/or "linked catalogue subjects only".
 */
export function filterTimetableEntries(
  entries: readonly TimetableEntry[],
  query: string,
  onlyCatalogue: boolean,
): TimetableEntry[] {
  const q = query.trim().toLowerCase();

  return entries.flatMap((entry) => {
    const dateMatches =
      q.length > 0 &&
      (entry.dateLabel.toLowerCase().includes(q) ||
        entry.dayLabel.toLowerCase().includes(q) ||
        entry.isoDate.includes(q));

    const filteredSlots: TimetableSlot[] = [];

    for (const slot of entry.slots) {
      const slotMetaMatches =
        q.length > 0 &&
        (slot.startTime.toLowerCase().includes(q) ||
          slot.duration.toLowerCase().includes(q) ||
          (slot.groupHeading?.toLowerCase().includes(q) ?? false));

      const subjects = slot.subjects.filter((subject) => {
        if (onlyCatalogue && !subject.catalogueSubject) return false;
        if (!q || dateMatches || slotMetaMatches) return true;
        return (
          subject.label.toLowerCase().includes(q) ||
          (subject.catalogueSubject?.toLowerCase().includes(q) ?? false)
        );
      });

      if (subjects.length > 0) {
        filteredSlots.push({
          ...slot,
          subjects,
        });
      }
    }

    if (filteredSlots.length === 0) return [];
    return [{ ...entry, slots: filteredSlots }];
  });
}

/** Counts distinct Lambda Prep catalogue subjects linked in a timetable. */
export function countLinkedCatalogueSubjects(timetable: ExamTimetable): number {
  const unique = new Set<string>();
  for (const entry of timetable.entries) {
    for (const slot of entry.slots) {
      for (const subject of slot.subjects) {
        if (subject.catalogueSubject) unique.add(subject.catalogueSubject);
      }
    }
  }
  return unique.size;
}

export function getTimetableForBoard(board: TimetableBoard): ExamTimetable {
  return board === 'ISC' ? ISC_2027_TIMETABLE : ICSE_2027_TIMETABLE;
}

export interface SubjectExamSchedule {
  isoDate: string;
  dayLabel: string;
  dateLabel: string;
  startTime: string;
  duration: string;
  paperLabel: string;
}

/**
 * Finds the scheduled 2027 exam date(s) for a canonical Lambda Prep catalogue
 * subject on the given board. Returns the earliest matching paper first.
 */
export function getSubjectExamSchedule(
  board: TimetableBoard,
  catalogueSubject: string,
): SubjectExamSchedule | null {
  const timetable = getTimetableForBoard(board);
  const target = catalogueSubject.trim().toLowerCase();
  for (const entry of timetable.entries) {
    for (const slot of entry.slots) {
      for (const subject of slot.subjects) {
        if (subject.catalogueSubject?.toLowerCase() === target) {
          return {
            isoDate: entry.isoDate,
            dayLabel: entry.dayLabel,
            dateLabel: entry.dateLabel,
            startTime: slot.startTime,
            duration: slot.duration,
            paperLabel: subject.label,
          };
        }
      }
    }
  }
  return null;
}

/**
 * Returns true when the 2027 timetable announcement popup should be shown
 * again — either on first visit, or once at least 7 days
 * (`TIMETABLE_ANNOUNCEMENT_COOLDOWN_MS`) have elapsed since the user closed it.
 */
export function shouldShowTimetableAnnouncement(
  storedDismissedAt: string | null,
  nowMs: number = Date.now(),
): boolean {
  if (!storedDismissedAt) return true;
  const dismissedAt = Number(storedDismissedAt);
  if (!Number.isFinite(dismissedAt) || dismissedAt <= 0) return true;
  // Guard against future clock skew so a stale future timestamp cannot suppress the popup indefinitely.
  if (dismissedAt > nowMs + 60_000) return true;
  return nowMs - dismissedAt >= TIMETABLE_ANNOUNCEMENT_COOLDOWN_MS;
}


