/**
 * The lists a persona is drawn from: US data, by decision 9. They are made-up
 * content, not interface text, so they live here and not in locales/en, like
 * the BIP39 word lists. Loaded only with the persona form.
 * Spec: docs/contrib/personas.md (sections 5.2, 5.4)
 */

export const GENDERS = ['Woman', 'Man', 'Non-binary'] as const;

export const FIRST_NAMES: { woman: readonly string[]; man: readonly string[]; nonbinary: readonly string[] } = {
  woman: [
    'Abigail', 'Ada', 'Alice', 'Amara', 'Anna', 'Beatrice', 'Bianca', 'Camila', 'Caroline', 'Celia',
    'Claire', 'Daisy', 'Delia', 'Elena', 'Eliza', 'Ella', 'Esther', 'Fiona', 'Frances', 'Georgia',
    'Grace', 'Hannah', 'Harper', 'Hazel', 'Iris', 'Isla', 'Ivy', 'Jade', 'Josephine', 'June',
    'Kara', 'Laila', 'Leah', 'Lena', 'Lila', 'Lucy', 'Mabel', 'Maya', 'Mila', 'Naomi',
    'Nina', 'Nora', 'Olive', 'Paige', 'Penelope', 'Priya', 'Rosa', 'Ruby', 'Sadie', 'Sara',
    'Stella', 'Tessa', 'Thea', 'Vera', 'Violet', 'Willa', 'Yara', 'Zara', 'Zoe', 'Clara',
  ],
  man: [
    'Aaron', 'Adrian', 'Alan', 'Arthur', 'Ben', 'Caleb', 'Calvin', 'Carlos', 'Daniel', 'David',
    'Dean', 'Eli', 'Elliot', 'Emmett', 'Ethan', 'Felix', 'Gabriel', 'George', 'Gideon', 'Grant',
    'Henry', 'Hugo', 'Isaac', 'Jack', 'Jacob', 'James', 'Jonah', 'Julian', 'Kenji', 'Leo',
    'Levi', 'Liam', 'Lucas', 'Malcolm', 'Mateo', 'Mason', 'Miles', 'Nathan', 'Noah', 'Oliver',
    'Omar', 'Oscar', 'Owen', 'Paul', 'Peter', 'Ravi', 'Samuel', 'Silas', 'Simon', 'Theo',
    'Thomas', 'Victor', 'Wade', 'Walter', 'Wesley', 'Xavier', 'Zane', 'Elias', 'Hector', 'Rafael',
  ],
  nonbinary: [
    'Alex', 'Arden', 'Avery', 'Blake', 'Cameron', 'Casey', 'Charlie', 'Dakota', 'Drew', 'Eden',
    'Ellis', 'Emerson', 'Finley', 'Hayden', 'Jamie', 'Jesse', 'Jordan', 'Kai', 'Kendall', 'Lane',
    'Logan', 'Marlowe', 'Morgan', 'Parker', 'Peyton', 'Quinn', 'Reese', 'Remy', 'Riley', 'River',
    'Robin', 'Rowan', 'Sage', 'Sawyer', 'Shiloh', 'Skyler', 'Sutton', 'Tatum', 'Taylor', 'Wren',
  ],
};

export const LAST_NAMES: readonly string[] = [
  'Abbott', 'Alvarez', 'Bailey', 'Barker', 'Bennett', 'Bishop', 'Blake', 'Bowen', 'Brooks', 'Burke',
  'Caldwell', 'Carter', 'Castillo', 'Chandler', 'Chen', 'Clarke', 'Cole', 'Collins', 'Cruz', 'Dalton',
  'Daniels', 'Dawson', 'Delgado', 'Dixon', 'Doyle', 'Duncan', 'Ellis', 'Emerson', 'Fischer', 'Fleming',
  'Flores', 'Ford', 'Foster', 'Garcia', 'Gibson', 'Grant', 'Graves', 'Hale', 'Hayes', 'Holland',
  'Hughes', 'Ito', 'Jensen', 'Keller', 'Kim', 'Knight', 'Lambert', 'Larsen', 'Lind', 'Lopez',
  'Marsh', 'Martin', 'Mendez', 'Meyer', 'Morales', 'Murphy', 'Nakamura', 'Navarro', 'Nguyen', 'Nolan',
  'Okafor', 'Olsen', 'Ortiz', 'Owens', 'Palmer', 'Park', 'Patel', 'Pearson', 'Perry', 'Porter',
  'Quinn', 'Ramos', 'Reed', 'Reyes', 'Riley', 'Rivera', 'Rowe', 'Russo', 'Sandoval', 'Santos',
  'Schmidt', 'Shah', 'Sharp', 'Silva', 'Sloan', 'Stone', 'Sullivan', 'Tanaka', 'Torres', 'Tran',
  'Vance', 'Vargas', 'Walsh', 'Ward', 'Webb', 'Wells', 'West', 'Wilder', 'Young', 'Zimmerman',
];

/** A real US city, its state, and the low and high ends of its ZIP range. */
export const CITIES: readonly (readonly [city: string, state: string, zipLow: number, zipHigh: number])[] = [
  ['Albany', 'NY', 12202, 12210], ['Albuquerque', 'NM', 87101, 87123], ['Anchorage', 'AK', 99501, 99518],
  ['Ann Arbor', 'MI', 48103, 48109], ['Asheville', 'NC', 28801, 28806], ['Atlanta', 'GA', 30303, 30350],
  ['Austin', 'TX', 78701, 78759], ['Baltimore', 'MD', 21201, 21239], ['Baton Rouge', 'LA', 70801, 70820],
  ['Billings', 'MT', 59101, 59106], ['Birmingham', 'AL', 35203, 35235], ['Boise', 'ID', 83702, 83716],
  ['Boston', 'MA', 2108, 2137], ['Boulder', 'CO', 80301, 80310], ['Brooklyn', 'NY', 11201, 11239],
  ['Buffalo', 'NY', 14201, 14227], ['Burlington', 'VT', 5401, 5408], ['Charleston', 'SC', 29401, 29414],
  ['Charlotte', 'NC', 28202, 28277], ['Cheyenne', 'WY', 82001, 82009], ['Chicago', 'IL', 60601, 60661],
  ['Cincinnati', 'OH', 45202, 45248], ['Cleveland', 'OH', 44101, 44135], ['Columbus', 'OH', 43201, 43235],
  ['Dallas', 'TX', 75201, 75254], ['Denver', 'CO', 80202, 80239], ['Des Moines', 'IA', 50309, 50321],
  ['Detroit', 'MI', 48201, 48239], ['Durham', 'NC', 27701, 27713], ['El Paso', 'TX', 79901, 79938],
  ['Eugene', 'OR', 97401, 97405], ['Fargo', 'ND', 58102, 58104], ['Fresno', 'CA', 93701, 93728],
  ['Grand Rapids', 'MI', 49503, 49548], ['Hartford', 'CT', 6103, 6120], ['Honolulu', 'HI', 96813, 96826],
  ['Houston', 'TX', 77002, 77099], ['Indianapolis', 'IN', 46201, 46260], ['Jackson', 'MS', 39201, 39213],
  ['Jacksonville', 'FL', 32202, 32277], ['Jersey City', 'NJ', 7302, 7311], ['Kansas City', 'MO', 64105, 64157],
  ['Knoxville', 'TN', 37902, 37938], ['Las Vegas', 'NV', 89101, 89149], ['Lexington', 'KY', 40502, 40517],
  ['Little Rock', 'AR', 72201, 72227], ['Los Angeles', 'CA', 90001, 90089], ['Louisville', 'KY', 40202, 40299],
  ['Madison', 'WI', 53703, 53726], ['Manchester', 'NH', 3101, 3111], ['Memphis', 'TN', 38103, 38141],
  ['Miami', 'FL', 33125, 33158], ['Milwaukee', 'WI', 53202, 53233], ['Minneapolis', 'MN', 55401, 55455],
  ['Missoula', 'MT', 59801, 59808], ['Nashville', 'TN', 37201, 37221], ['New Haven', 'CT', 6510, 6519],
  ['New Orleans', 'LA', 70112, 70131], ['New York', 'NY', 10001, 10282], ['Newark', 'NJ', 7102, 7114],
  ['Norfolk', 'VA', 23502, 23523], ['Oakland', 'CA', 94601, 94621], ['Oklahoma City', 'OK', 73102, 73179],
  ['Omaha', 'NE', 68102, 68164], ['Orlando', 'FL', 32801, 32839], ['Philadelphia', 'PA', 19102, 19154],
  ['Phoenix', 'AZ', 85003, 85054], ['Pittsburgh', 'PA', 15201, 15237], ['Portland', 'ME', 4101, 4112],
  ['Portland', 'OR', 97201, 97239], ['Providence', 'RI', 2903, 2909], ['Raleigh', 'NC', 27601, 27617],
  ['Reno', 'NV', 89501, 89523], ['Richmond', 'VA', 23219, 23237], ['Rochester', 'NY', 14604, 14626],
  ['Sacramento', 'CA', 95811, 95838], ['Salt Lake City', 'UT', 84101, 84121], ['San Antonio', 'TX', 78201, 78259],
  ['San Diego', 'CA', 92101, 92199], ['San Francisco', 'CA', 94102, 94134], ['San Jose', 'CA', 95110, 95139],
  ['Santa Fe', 'NM', 87501, 87508], ['Savannah', 'GA', 31401, 31419], ['Seattle', 'WA', 98101, 98199],
  ['Sioux Falls', 'SD', 57103, 57110], ['Spokane', 'WA', 99201, 99224], ['St. Louis', 'MO', 63101, 63139],
  ['St. Paul', 'MN', 55101, 55130], ['Tacoma', 'WA', 98402, 98422], ['Tallahassee', 'FL', 32301, 32312],
  ['Tampa', 'FL', 33602, 33647], ['Tucson', 'AZ', 85701, 85750], ['Tulsa', 'OK', 74103, 74137],
  ['Washington', 'DC', 20001, 20037],
];

/** Each state's and DC's name by its two-letter code: a state typed in full still
 *  finds its area codes (section 5.4). */
export const STATE_NAMES: Readonly<Record<string, string>> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut',
  DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois',
  IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana',
  NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York',
  NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania',
  RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah',
  VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
};

export const STREET_NAMES: readonly string[] = [
  'Alder', 'Aspen', 'Bay', 'Birch', 'Bluff', 'Brook', 'Cedar', 'Cherry', 'Chestnut', 'Cliff',
  'Clover', 'Cottage', 'Creek', 'Cypress', 'Dogwood', 'Elm', 'Fern', 'Garden', 'Glen', 'Grove',
  'Harbor', 'Hawthorn', 'Heron', 'Hickory', 'Highland', 'Hill', 'Holly', 'Juniper', 'Lake', 'Laurel',
  'Linden', 'Magnolia', 'Maple', 'Meadow', 'Mill', 'Oak', 'Orchard', 'Park', 'Pine', 'Poplar',
  'Prairie', 'Quarry', 'Ridge', 'River', 'Rose', 'Sage', 'Spring', 'Sycamore', 'Willow', 'Winding',
];
export const STREET_SUFFIXES: readonly string[] = ['St', 'Ave', 'Rd', 'Ln', 'Ct', 'Dr', 'Way', 'Pl', 'Blvd'];

export const OCCUPATIONS: readonly string[] = [
  'Accountant', 'Architect', 'Baker', 'Barista', 'Bookkeeper', 'Carpenter', 'Chef', 'Copywriter', 'Data analyst', 'Dental hygienist',
  'Electrician', 'Event planner', 'Florist', 'Graphic designer', 'High school teacher', 'Illustrator', 'Interior designer', 'Landscape architect', 'Librarian', 'Machinist',
  'Marketing manager', 'Mechanical engineer', 'Nurse', 'Occupational therapist', 'Office manager', 'Paralegal', 'Pharmacist', 'Photographer', 'Physical therapist', 'Pilot',
  'Product designer', 'Project manager', 'Real estate agent', 'Recruiter', 'Sales associate', 'Social worker', 'Software developer', 'Sound engineer', 'Surveyor', 'Tailor',
  'Technical writer', 'Translator', 'Travel agent', 'UX researcher', 'Veterinary technician', 'Video editor', 'Web developer', 'Welder', 'Wine buyer', 'Yoga instructor',
];

export const COMPANY_TRADES: readonly string[] = ['Studio', 'Works', 'Supply', 'Labs', 'Partners', 'Co.', 'Collective', 'Group', 'Design', 'Goods'];

export const LANGUAGES: readonly string[] = [
  'English', 'Spanish', 'French', 'German', 'Italian', 'Portuguese', 'Dutch', 'Swedish', 'Norwegian', 'Danish',
  'Polish', 'Czech', 'Greek', 'Turkish', 'Arabic', 'Hebrew', 'Hindi', 'Bengali', 'Japanese', 'Korean',
  'Mandarin', 'Cantonese', 'Vietnamese', 'Thai', 'Tagalog', 'Finnish', 'Croatian', 'Hungarian', 'Slovak', 'Slovenian',
];

/** The language a persona of each country speaks; where a country has several, its town's
 *  (TOWN_LANGUAGE, from the town's language region, section 16.5) comes first. */
export const COUNTRY_LANGUAGE: Readonly<Record<string, string>> = {
  US: 'English', AT: 'German', AU: 'English', BE: 'Dutch', CH: 'German', CL: 'Spanish', CZ: 'Czech', DE: 'German',
  DK: 'Danish', ES: 'Spanish', FI: 'Finnish', FR: 'French', HR: 'Croatian', HU: 'Hungarian', IT: 'Italian',
  MX: 'Spanish', NO: 'Norwegian', NZ: 'English', PL: 'Polish', SE: 'Swedish', SI: 'Slovenian', SK: 'Slovak', ZA: 'English',
};
export const TOWN_LANGUAGE: Readonly<Record<string, string>> = { nl: 'Dutch', fr: 'French', de: 'German', it: 'Italian', sv: 'Swedish' };
/** The languages of a country with several, as its Language menu lists them first: its town regions' (TOWN_LANGUAGE),
 *  and Belgium's German. Every other country lists its COUNTRY_LANGUAGE. */
export const COUNTRY_LANGUAGES: Readonly<Record<string, readonly string[]>> = {
  BE: ['Dutch', 'French', 'German'], CH: ['German', 'French', 'Italian'], FI: ['Finnish', 'Swedish'],
};

/** Words of the BIP39 list a persona's username never carries: a sign-up name reads as a person's,
 *  and "AccuseAssault502" or "YouDumb987" does not. The app's own username generator is not changed. */
export const HARSH_WORDS: readonly string[] = [
  'abuse', 'addict', 'anger', 'angry', 'arrest', 'assault', 'attack', 'awful', 'bitter', 'blame', 'bleak', 'blood',
  'bomb', 'bullet', 'crime', 'cruel', 'damage', 'danger', 'dirt', 'disease', 'divorce', 'dumb', 'enemy', 'evil',
  'exile', 'fat', 'fatal', 'fault', 'fever', 'fury', 'guilt', 'gun', 'harsh', 'horror', 'hurt', 'injury', 'insane',
  'lazy', 'lonely', 'mad', 'misery', 'mistake', 'nasty', 'panic', 'penalty', 'poverty', 'prison', 'problem', 'punch',
  'riot', 'rude', 'sad', 'sadness', 'scare', 'shock', 'sick', 'skull', 'struggle', 'suspect', 'tired', 'toilet',
  'tragic', 'trap', 'trouble', 'ugly', 'unhappy', 'upset', 'useless', 'vicious', 'virus', 'warfare', 'weapon', 'worry',
  'wreck', 'wrong',
  // Seen in rolled usernames (RifleFog456, SurveyDestroy110), and the rest of their kind.
  'abandon', 'accuse', 'afraid', 'alcohol', 'anxiety', 'betray', 'blind', 'broken', 'cannon', 'chaos', 'crazy',
  'crush', 'despair', 'destroy', 'exhaust', 'garbage', 'gloom', 'grief', 'hazard', 'ill', 'illegal', 'jealous',
  'knife', 'lawsuit', 'liar', 'neglect', 'nuclear', 'orphan', 'pistol', 'regret', 'reject', 'rifle', 'shoot',
  'siege', 'suffer', 'sword', 'trash', 'waste', 'weird',
  // The rest of the list read once more for the same kinds: illness, harm, weapons, crime, death and refuse.
  'accident', 'armed', 'asthma', 'blade', 'burden', 'chronic', 'cigar', 'crash', 'debris', 'demise', 'denial',
  'disorder', 'execute', 'fatigue', 'illness', 'inflict', 'inject', 'inmate', 'junk', 'razor', 'symptom', 'tobacco',
  'trigger', 'whip',
];

export const COLORS: readonly string[] = [
  'Amber', 'Burgundy', 'Charcoal', 'Coral', 'Cream', 'Crimson', 'Emerald', 'Forest green', 'Gold', 'Indigo',
  'Lavender', 'Lilac', 'Mint', 'Moss green', 'Mustard', 'Navy', 'Ochre', 'Olive', 'Peach', 'Periwinkle',
  'Plum', 'Rust', 'Sage', 'Sand', 'Sky blue', 'Slate', 'Teal', 'Terracotta', 'Turquoise', 'Violet',
];

/** A job and the hobbies that are its own work: never rolled together ("Baker. Baking on the weekends."). */
export const SAME_WORK: Readonly<Record<string, readonly string[]>> = {
  Baker: ['Baking'],
  Chef: ['Cooking', 'Baking'],
  Photographer: ['Photography'],
  'Yoga instructor': ['Yoga'],
  Copywriter: ['Writing'],
  'Technical writer': ['Writing'],
  Carpenter: ['Woodworking'],
  Illustrator: ['Sketching'],
  Tailor: ['Embroidery', 'Knitting'],
  Librarian: ['Reading'],
  Florist: ['Gardening'],
  'Landscape architect': ['Gardening'],
};

export const HOBBIES: readonly string[] = [
  'Baking', 'Birdwatching', 'Board games', 'Bouldering', 'Calligraphy', 'Camping', 'Ceramics', 'Chess', 'Cooking', 'Crosswords',
  'Cycling', 'Embroidery', 'Fishing', 'Gardening', 'Hiking', 'Jigsaw puzzles', 'Kayaking', 'Knitting', 'Woodworking', 'Painting',
  'Photography', 'Piano', 'Pottery', 'Reading', 'Running', 'Sailing', 'Sketching', 'Skiing', 'Stargazing', 'Surfing',
  'Swimming', 'Tennis', 'Thrifting', 'Trail running', 'Ukulele', 'Volunteering', 'Watercolor', 'Writing', 'Yoga', 'Foraging',
];

/** Short lower-case words for an email handle ("pine.harbor"). */
export const HANDLE_WORDS: readonly string[] = [
  'acorn', 'amber', 'arbor', 'aspen', 'bay', 'birch', 'bloom', 'brook', 'canyon', 'cedar',
  'cliff', 'clover', 'coast', 'comet', 'coral', 'cove', 'creek', 'dawn', 'delta', 'dune',
  'ember', 'fern', 'field', 'finch', 'fjord', 'frost', 'glade', 'grove', 'harbor', 'hazel',
  'heron', 'hollow', 'iris', 'isle', 'juniper', 'lake', 'lark', 'leaf', 'maple', 'marsh',
  'meadow', 'mesa', 'mist', 'moss', 'oak', 'orchid', 'pebble', 'pine', 'plume', 'prairie',
  'quartz', 'rain', 'reed', 'ridge', 'river', 'robin', 'sage', 'shore', 'sparrow', 'spruce',
  'stone', 'summit', 'thistle', 'tide', 'trail', 'vale', 'willow', 'wren',
];

/** Common security questions, offered first by Add question. */
export const SECURITY_QUESTIONS: readonly string[] = [
  'What was the name of your first pet?',
  'In what city did your parents meet?',
  'What was your childhood nickname?',
  'What street did you grow up on?',
  'What was the make of your first car?',
  'What is your oldest sibling\'s middle name?',
  'What was the name of your elementary school?',
  'What was your favorite food as a child?',
  'In what town was your first job?',
  'What was the name of your first teacher?',
  'What is the name of the hospital where you were born?',
  'What was your dream job as a child?',
];
