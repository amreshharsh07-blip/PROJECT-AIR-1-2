import { ExamCountdown, SchoolSchedule, Subject, SyllabusCheckpoint } from './types';

export const CAMPUS_HERO_IMAGE = '/src/assets/images/kon_air_campus_hero_1798571356588.jpg';
export const STUDY_ROOM_IMAGE = '/src/assets/images/study_room_ambient_1798571356545.jpg';

export const VILLAIN_PRESETS = [
  {
    id: 'hourglass',
    name: 'Chronos — Procrastination Sentinel',
    description: 'Drains momentum every time scheduled blocks slip past midnight.',
    imageUrl: '/src/assets/images/villain_hourglass_sentinel_1798571356499.jpg',
  },
  {
    id: 'prism',
    name: 'Eclipse — Distraction Prism',
    description: 'Fractures deep study sessions into shallow, interrupted fragments.',
    imageUrl: '/src/assets/images/villain_prism_eclipse_1798571356005.jpg',
  },
  {
    id: 'monolith',
    name: 'Obsidian — Backlog Monolith',
    description: 'Grows heavier with every skipped lecture, DPP, and missed sheet.',
    imageUrl: '/src/assets/images/villain_backlog_monolith_1798571356171.jpg',
  },
];

export const DEFAULT_COUNTDOWNS: ExamCountdown[] = [];

export interface SyllabusTemplateItem {
  chapterId: string;
  subject: Subject;
  unit: string;
  chapterName: string;
  order: number;
}

export const JEE_SYLLABUS_TEMPLATE: SyllabusTemplateItem[] = [
  // Physics
  { chapterId: 'phy-units', subject: 'Physics', unit: 'Mechanics', chapterName: 'Units, Dimensions & Errors', order: 1 },
  { chapterId: 'phy-kinematics', subject: 'Physics', unit: 'Mechanics', chapterName: 'Kinematics (1D & 2D)', order: 2 },
  { chapterId: 'phy-nlm', subject: 'Physics', unit: 'Mechanics', chapterName: 'Laws of Motion & Friction', order: 3 },
  { chapterId: 'phy-wpe', subject: 'Physics', unit: 'Mechanics', chapterName: 'Work, Energy & Power', order: 4 },
  { chapterId: 'phy-com', subject: 'Physics', unit: 'Mechanics', chapterName: 'Centre of Mass & Collisions', order: 5 },
  { chapterId: 'phy-rotation', subject: 'Physics', unit: 'Mechanics', chapterName: 'Rotational Dynamics', order: 6 },
  { chapterId: 'phy-gravitation', subject: 'Physics', unit: 'Mechanics', chapterName: 'Gravitation', order: 7 },
  { chapterId: 'phy-fluids', subject: 'Physics', unit: 'Properties of Matter', chapterName: 'Mechanical Properties & Fluids', order: 8 },
  { chapterId: 'phy-thermo', subject: 'Physics', unit: 'Thermal Physics', chapterName: 'Thermodynamics & KTG', order: 9 },
  { chapterId: 'phy-shm', subject: 'Physics', unit: 'Oscillations & Waves', chapterName: 'SHM & Mechanical Waves', order: 10 },
  { chapterId: 'phy-electro', subject: 'Physics', unit: 'Electrodynamics', chapterName: 'Electrostatics & Capacitance', order: 11 },
  { chapterId: 'phy-current', subject: 'Physics', unit: 'Electrodynamics', chapterName: 'Current Electricity', order: 12 },
  { chapterId: 'phy-magnetism', subject: 'Physics', unit: 'Electrodynamics', chapterName: 'Magnetic Effects of Current', order: 13 },
  { chapterId: 'phy-emi', subject: 'Physics', unit: 'Electrodynamics', chapterName: 'EMI & Alternating Current', order: 14 },
  { chapterId: 'phy-optics', subject: 'Physics', unit: 'Optics', chapterName: 'Ray & Wave Optics', order: 15 },
  { chapterId: 'phy-modern', subject: 'Physics', unit: 'Modern Physics', chapterName: 'Modern Physics & Semiconductors', order: 16 },

  // Chemistry
  { chapterId: 'chem-mole', subject: 'Chemistry', unit: 'Physical', chapterName: 'Mole Concept & Stoichiometry', order: 1 },
  { chapterId: 'chem-atomic', subject: 'Chemistry', unit: 'Physical', chapterName: 'Atomic Structure', order: 2 },
  { chapterId: 'chem-thermo', subject: 'Chemistry', unit: 'Physical', chapterName: 'Chemical Thermodynamics', order: 3 },
  { chapterId: 'chem-eqm', subject: 'Chemistry', unit: 'Physical', chapterName: 'Chemical & Ionic Equilibrium', order: 4 },
  { chapterId: 'chem-solutions', subject: 'Chemistry', unit: 'Physical', chapterName: 'Solutions & Colligative Properties', order: 5 },
  { chapterId: 'chem-electro', subject: 'Chemistry', unit: 'Physical', chapterName: 'Electrochemistry', order: 6 },
  { chapterId: 'chem-kinetics', subject: 'Chemistry', unit: 'Physical', chapterName: 'Chemical Kinetics', order: 7 },
  { chapterId: 'chem-periodic', subject: 'Chemistry', unit: 'Inorganic', chapterName: 'Periodic Classification', order: 8 },
  { chapterId: 'chem-bonding', subject: 'Chemistry', unit: 'Inorganic', chapterName: 'Chemical Bonding', order: 9 },
  { chapterId: 'chem-coord', subject: 'Chemistry', unit: 'Inorganic', chapterName: 'Coordination Compounds', order: 10 },
  { chapterId: 'chem-pblock', subject: 'Chemistry', unit: 'Inorganic', chapterName: 'p-, d- & f-Block Elements', order: 11 },
  { chapterId: 'chem-goc', subject: 'Chemistry', unit: 'Organic', chapterName: 'GOC & Isomerism', order: 12 },
  { chapterId: 'chem-hydro', subject: 'Chemistry', unit: 'Organic', chapterName: 'Hydrocarbons & Haloalkanes', order: 13 },
  { chapterId: 'chem-oxygen', subject: 'Chemistry', unit: 'Organic', chapterName: 'Alcohols, Phenols, Aldehydes & Ketones', order: 14 },
  { chapterId: 'chem-amines', subject: 'Chemistry', unit: 'Organic', chapterName: 'Amines & Biomolecules', order: 15 },

  // Mathematics
  { chapterId: 'math-quad', subject: 'Mathematics', unit: 'Algebra', chapterName: 'Quadratic Equations & Complex Numbers', order: 1 },
  { chapterId: 'math-seq', subject: 'Mathematics', unit: 'Algebra', chapterName: 'Sequences, Series & Binomial', order: 2 },
  { chapterId: 'math-pnc', subject: 'Mathematics', unit: 'Algebra', chapterName: 'Permutations & Combinations', order: 3 },
  { chapterId: 'math-mat', subject: 'Mathematics', unit: 'Algebra', chapterName: 'Matrices & Determinants', order: 4 },
  { chapterId: 'math-prob', subject: 'Mathematics', unit: 'Algebra', chapterName: 'Probability & Statistics', order: 5 },
  { chapterId: 'math-trig', subject: 'Mathematics', unit: 'Trigonometry', chapterName: 'Trigonometric Ratios & Equations', order: 6 },
  { chapterId: 'math-lines', subject: 'Mathematics', unit: 'Coordinate', chapterName: 'Straight Lines & Circles', order: 7 },
  { chapterId: 'math-conics', subject: 'Mathematics', unit: 'Coordinate', chapterName: 'Parabola, Ellipse & Hyperbola', order: 8 },
  { chapterId: 'math-functions', subject: 'Mathematics', unit: 'Calculus', chapterName: 'Sets, Relations & Functions', order: 9 },
  { chapterId: 'math-lcd', subject: 'Mathematics', unit: 'Calculus', chapterName: 'Limits, Continuity & Differentiability', order: 10 },
  { chapterId: 'math-aod', subject: 'Mathematics', unit: 'Calculus', chapterName: 'Applications of Derivatives', order: 11 },
  { chapterId: 'math-indef', subject: 'Mathematics', unit: 'Calculus', chapterName: 'Indefinite & Definite Integration', order: 12 },
  { chapterId: 'math-area-de', subject: 'Mathematics', unit: 'Calculus', chapterName: 'Area Under Curves & Diff. Equations', order: 13 },
  { chapterId: 'math-vectors', subject: 'Mathematics', unit: 'Vectors & 3D', chapterName: 'Vectors & 3D Geometry', order: 14 },
];

export const SUBJECTS: Subject[] = ['Physics', 'Chemistry', 'Mathematics'];
export const SYLLABUS_CHECKS = ['theory', 'notes', 'dpp', 'modules', 'revision', 'ncert', 'pyq'] as const;
export const SYLLABUS_CHECK_LABELS: Record<(typeof SYLLABUS_CHECKS)[number], string> = {
  theory: 'Theory',
  notes: 'Notes',
  dpp: 'DPP',
  modules: 'Modules',
  revision: 'Revision',
  ncert: 'NCERT',
  pyq: 'PYQ',
};
export const DEFAULT_SYLLABUS_CHECKPOINTS: SyllabusCheckpoint[] = SYLLABUS_CHECKS.map((key) => ({
  key,
  label: SYLLABUS_CHECK_LABELS[key],
}));

export const DEFAULT_SCHOOL_SCHEDULE: SchoolSchedule = {
  holidayDates: [],
  holidayWeekdays: [0], // Sunday holiday
  notificationsEnabled: true,
  periods: [
    {
      id: 'p1',
      label: '1st Period',
      subject: 'Physics',
      type: 'period',
      startTime: '09:00',
      endTime: '11:00',
    },
    {
      id: 'b1',
      label: 'Short Break',
      type: 'break',
      startTime: '11:00',
      endTime: '11:15',
    },
    {
      id: 'p2',
      label: '2nd Period',
      subject: 'Chemistry',
      type: 'period',
      startTime: '11:15',
      endTime: '13:00',
    },
    {
      id: 'lunch',
      label: 'Lunch Break',
      type: 'lunch',
      startTime: '13:00',
      endTime: '14:00',
    },
    {
      id: 'p3',
      label: '3rd Period',
      subject: 'Mathematics',
      type: 'period',
      startTime: '14:00',
      endTime: '16:00',
    },
    {
      id: 'b2',
      label: 'Evening Break',
      type: 'break',
      startTime: '16:00',
      endTime: '16:15',
    },
    {
      id: 'p4',
      label: '4th Period',
      subject: 'Self-Study & Doubts',
      type: 'period',
      startTime: '16:15',
      endTime: '17:30',
    },
  ],
};
