/* ==========================================================================
   TX farmS — Northern Nigeria Hausa Dialect Detection & Localization
   ========================================================================== */

const NORTHERN_DIALECT_MAP = [
  { keys: ['kano', 'dawakin', 'wudil', 'bichi', 'rano'], state: 'Kano', dialect: 'Kananci' },
  { keys: ['jigawa', 'dutse', 'hadejia', 'gumel', 'kazaure'], state: 'Jigawa', dialect: 'Kananci' },
  { keys: ['katsina', 'daura', 'funtua', 'malumfashi'], state: 'Katsina', dialect: 'Katsinanci' },
  { keys: ['sokoto', 'bodinga', 'wurno', 'tambawal'], state: 'Sokoto', dialect: 'Sakkwatanci' },
  { keys: ['kebbi', 'birnin kebbi', 'argungu', 'yauri', 'zuru'], state: 'Kebbi', dialect: 'Sakkwatanci' },
  { keys: ['zamfara', 'gusau', 'kaura namoda', 'talata mafara'], state: 'Zamfara', dialect: 'Sakkwatanci' },
  { keys: ['kaduna', 'zaria', 'kafanchan', 'samaru'], state: 'Kaduna', dialect: 'Zazzaganci' },
  { keys: ['bauchi', 'azare', 'misau', 'jamaare'], state: 'Bauchi', dialect: 'Bausanci' },
  { keys: ['gombe', 'kaltungo', 'dukku'], state: 'Gombe', dialect: 'Bausanci' },
  { keys: ['borno', 'maiduguri', 'biu'], state: 'Borno', dialect: 'Hausa ta Yau da Kullum' },
  { keys: ['yobe', 'damaturu', 'potiskum', 'gashua'], state: 'Yobe', dialect: 'Hausa ta Yau da Kullum' },
  { keys: ['adamawa', 'yola', 'mubi', 'numan'], state: 'Adamawa', dialect: 'Hausa ta Yau da Kullum' },
  { keys: ['taraba', 'jalingo', 'wukari'], state: 'Taraba', dialect: 'Hausa ta Yau da Kullum' },
  { keys: ['niger', 'minna', 'bida', 'suleja', 'kontagora'], state: 'Niger', dialect: 'Hausa ta Yau da Kullum' },
  { keys: ['plateau', 'jos', 'pankshin'], state: 'Plateau', dialect: 'Hausa ta Yau da Kullum' },
  { keys: ['nasarawa', 'lafia', 'keffi', 'akwanga'], state: 'Nasarawa', dialect: 'Hausa ta Yau da Kullum' },
  { keys: ['benue', 'makurdi', 'gboko', 'otukpo'], state: 'Benue', dialect: 'Hausa ta Yau da Kullum' },
  { keys: ['kogi', 'lokoja', 'okene'], state: 'Kogi', dialect: 'Hausa ta Yau da Kullum' },
  { keys: ['kwara', 'ilorin', 'offa'], state: 'Kwara', dialect: 'Hausa ta Yau da Kullum' },
  { keys: ['abuja', 'fct', 'gwagwalada', 'kubwa'], state: 'FCT Abuja', dialect: 'Hausa ta Yau da Kullum' },
];

const DIALECT_GREETINGS = {
  Kananci: 'Barka da zuwa! Za mu taimaka maka da yanayin gona da lafiyar shuka.',
  Katsinanci: 'Sannu da zuwa! Bari mu duba yanayin ƙasa da shukar gonarka.',
  Sakkwatanci: 'Barka da zuwa! Mu duba halin gona da ruwan sama.',
  Zazzaganci: 'Sannu da zuwa! Za mu kula da lafiyar shukarka da yanayi.',
  Bausanci: 'Barka da zuwa! Ga bayanin yanayi da amfanin gona.',
  'Hausa ta Yau da Kullum': 'Barka da zuwa! Ga bayanan yanayin gona da lafiyar shuka.',
};

export function detectNorthernHausa(location = '') {
  const norm = String(location || '').trim().toLowerCase();
  if (!norm) return { isNorthern: false, state: null, dialect: null, greeting: null };

  for (const entry of NORTHERN_DIALECT_MAP) {
    if (entry.keys.some((k) => norm.includes(k))) {
      return {
        isNorthern: true,
        state: entry.state,
        dialect: entry.dialect,
        greeting: DIALECT_GREETINGS[entry.dialect],
      };
    }
  }
  return { isNorthern: false, state: null, dialect: null, greeting: null };
}

export const UI_TRANSLATIONS = {
  en: {
    farmRegTitle: 'Register Farmer & Farm',
    farmSubmit: 'Register Farm →',
    insightsTitle: 'Crop Health & Suitability',
    weatherLabel: 'Weather',
    cropHealthLabel: 'Crop Health',
    bestCropLabel: 'Best Suited Crop',
    soilMoistureLabel: 'Soil Moisture',
    advisoryLabel: 'Pest & Agronomist Advisory',
    obsTitle: 'Field Observation Navigator',
    takeMeThere: 'Take Me There (GPS)',
    simWalkStep: 'Simulate Walk Step',
    markResolved: 'Mark Resolved',
    guidanceLabel: 'Turn-by-Turn Field Guidance',
  },
  ha: {
    farmRegTitle: 'Yi Rajistar Manomi da Gona',
    farmSubmit: 'Ajiye Rajistar Gona →',
    insightsTitle: 'Lafiyar Shuka da Yanayi',
    weatherLabel: 'Yanayin Sama',
    cropHealthLabel: 'Lafiyar Shuka',
    bestCropLabel: 'Shukar da ta fi Dacewa',
    soilMoistureLabel: 'Danshin Ƙasa',
    advisoryLabel: 'Shawarar Kwararre da Kwari',
    obsTitle: 'Jagoran Duban Gona (GPS)',
    takeMeThere: 'Kai Ni Wurin (GPS)',
    simWalkStep: 'Gwada Tafiya Mataki',
    markResolved: 'An Magance',
    guidanceLabel: 'Umarnin Tafiya a Cikin Gona',
  },
};
