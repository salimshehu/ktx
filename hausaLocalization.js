/* ==========================================================================
   TX farmS — All-Nigeria Native Language & Dialect Detection (36 States + FCT)
   ========================================================================== */

const NIGERIAN_STATE_MAP = [
  // North-West & North-East (Hausa, Kanuri, Fulfulde)
  { keys: ['kano', 'dawakin', 'wudil', 'bichi', 'rano'], state: 'Kano', region: 'North-West', languageCode: 'ha', languageName: 'Hausa', dialect: 'Kananci' },
  { keys: ['jigawa', 'dutse', 'hadejia', 'gumel', 'kazaure'], state: 'Jigawa', region: 'North-West', languageCode: 'ha', languageName: 'Hausa', dialect: 'Kananci' },
  { keys: ['katsina', 'daura', 'funtua', 'malumfashi'], state: 'Katsina', region: 'North-West', languageCode: 'ha', languageName: 'Hausa', dialect: 'Katsinanci' },
  { keys: ['sokoto', 'bodinga', 'wurno', 'tambawal'], state: 'Sokoto', region: 'North-West', languageCode: 'ha', languageName: 'Hausa', dialect: 'Sakkwatanci' },
  { keys: ['kebbi', 'birnin kebbi', 'argungu', 'yauri', 'zuru'], state: 'Kebbi', region: 'North-West', languageCode: 'ha', languageName: 'Hausa', dialect: 'Sakkwatanci' },
  { keys: ['zamfara', 'gusau', 'kaura namoda', 'talata mafara'], state: 'Zamfara', region: 'North-West', languageCode: 'ha', languageName: 'Hausa', dialect: 'Sakkwatanci' },
  { keys: ['kaduna', 'zaria', 'kafanchan', 'samaru'], state: 'Kaduna', region: 'North-West', languageCode: 'ha', languageName: 'Hausa', dialect: 'Zazzaganci' },
  { keys: ['bauchi', 'azare', 'misau', 'jamaare'], state: 'Bauchi', region: 'North-East', languageCode: 'ha', languageName: 'Hausa', dialect: 'Bausanci' },
  { keys: ['gombe', 'kaltungo', 'dukku'], state: 'Gombe', region: 'North-East', languageCode: 'ha', languageName: 'Hausa', dialect: 'Bausanci' },
  { keys: ['borno', 'maiduguri', 'biu'], state: 'Borno', region: 'North-East', languageCode: 'kr', languageName: 'Kanuri', dialect: 'Yerwa Kanuri' },
  { keys: ['yobe', 'damaturu', 'potiskum', 'gashua'], state: 'Yobe', region: 'North-East', languageCode: 'kr', languageName: 'Kanuri', dialect: 'Manga / Kanuri' },
  { keys: ['adamawa', 'yola', 'mubi', 'numan'], state: 'Adamawa', region: 'North-East', languageCode: 'ff', languageName: 'Fulfulde', dialect: 'Adamawa Fulfulde' },
  { keys: ['taraba', 'jalingo', 'wukari'], state: 'Taraba', region: 'North-East', languageCode: 'ff', languageName: 'Fulfulde', dialect: 'Taraba Fulfulde' },

  // North-Central (Nupe, Tiv, Ebira/Igala, Hausa, Yoruba)
  { keys: ['niger', 'minna', 'bida', 'suleja', 'kontagora'], state: 'Niger', region: 'North-Central', languageCode: 'nupe', languageName: 'Nupe', dialect: 'Nupe / Hausa' },
  { keys: ['benue', 'makurdi', 'gboko', 'otukpo'], state: 'Benue', region: 'North-Central', languageCode: 'tiv', languageName: 'Tiv', dialect: 'Tiv / Idoma' },
  { keys: ['kogi', 'lokoja', 'okene', 'idah'], state: 'Kogi', region: 'North-Central', languageCode: 'ebira', languageName: 'Ebira', dialect: 'Ebira / Igala' },
  { keys: ['kwara', 'ilorin', 'offa'], state: 'Kwara', region: 'North-Central', languageCode: 'yo', languageName: 'Yoruba', dialect: 'Ilorin Yoruba' },
  { keys: ['plateau', 'jos', 'pankshin'], state: 'Plateau', region: 'North-Central', languageCode: 'ha', languageName: 'Hausa', dialect: 'Jos Plateau Hausa / Berom' },
  { keys: ['nasarawa', 'lafia', 'keffi', 'akwanga'], state: 'Nasarawa', region: 'North-Central', languageCode: 'ha', languageName: 'Hausa', dialect: 'Hausa / Eggon' },
  { keys: ['abuja', 'fct', 'gwagwalada', 'kubwa'], state: 'FCT Abuja', region: 'North-Central', languageCode: 'ha', languageName: 'Hausa', dialect: 'Hausa / Gbagyi' },

  // South-West (Yoruba)
  { keys: ['lagos', 'ikeja', 'lekki', 'badagry', 'epe', 'ikorodu'], state: 'Lagos', region: 'South-West', languageCode: 'yo', languageName: 'Yoruba', dialect: 'Èkó Yoruba' },
  { keys: ['oyo', 'ibadan', 'ogbomoso', 'iseyin'], state: 'Oyo', region: 'South-West', languageCode: 'yo', languageName: 'Yoruba', dialect: 'Ọ̀yọ́ Yoruba' },
  { keys: ['ogun', 'abeokuta', 'ijebu', 'sagamu', 'ota'], state: 'Ogun', region: 'South-West', languageCode: 'yo', languageName: 'Yoruba', dialect: 'Ẹ̀gbá / Ìjẹ̀bú Yoruba' },
  { keys: ['osun', 'osogbo', 'ife', 'ile-ife', 'ilesa'], state: 'Osun', region: 'South-West', languageCode: 'yo', languageName: 'Yoruba', dialect: 'Ifẹ̀ / Ìjẹ̀ṣà Yoruba' },
  { keys: ['ondo', 'akure', 'owo', 'ore'], state: 'Ondo', region: 'South-West', languageCode: 'yo', languageName: 'Yoruba', dialect: 'Oǹdó / Àkúrẹ́ Yoruba' },
  { keys: ['ekiti', 'ado-ekiti', 'ado ekiti', 'ikere'], state: 'Ekiti', region: 'South-West', languageCode: 'yo', languageName: 'Yoruba', dialect: 'Èkìtì Yoruba' },

  // South-East (Igbo)
  { keys: ['anambra', 'awka', 'onitsha', 'nnewi'], state: 'Anambra', region: 'South-East', languageCode: 'ig', languageName: 'Igbo', dialect: 'Ọnịcha / Anambra Igbo' },
  { keys: ['enugu', 'nsukka', 'awgu'], state: 'Enugu', region: 'South-East', languageCode: 'ig', languageName: 'Igbo', dialect: 'Wawa / Nsụka Igbo' },
  { keys: ['imo', 'owerri', 'orlu', 'okigwe'], state: 'Imo', region: 'South-East', languageCode: 'ig', languageName: 'Igbo', dialect: 'Owerre Igbo' },
  { keys: ['abia', 'umuahia', 'aba', 'ohafia'], state: 'Abia', region: 'South-East', languageCode: 'ig', languageName: 'Igbo', dialect: 'Ngwa / Umuahia Igbo' },
  { keys: ['ebonyi', 'abakaliki', 'afikpo'], state: 'Ebonyi', region: 'South-East', languageCode: 'ig', languageName: 'Igbo', dialect: 'Izii / Ebonyi Igbo' },

  // South-South (Nigerian Pidgin & Regional Native Tongues)
  { keys: ['rivers', 'port harcourt', 'bonny', 'obio-akpor'], state: 'Rivers', region: 'South-South', languageCode: 'pcm', languageName: 'Pidgin / Ikwerre', dialect: 'Rivers Pidgin & Ikwerre' },
  { keys: ['bayelsa', 'yenagoa', 'brass'], state: 'Bayelsa', region: 'South-South', languageCode: 'pcm', languageName: 'Pidgin / Ijaw', dialect: 'Ijaw (Izon) & Pidgin' },
  { keys: ['delta', 'asaba', 'warri', 'ughelli', 'sapele'], state: 'Delta', region: 'South-South', languageCode: 'pcm', languageName: 'Pidgin / Urhobo', dialect: 'Urhobo / Anioma & Pidgin' },
  { keys: ['edo', 'benin city', 'benin', 'auchi', 'ekpoma'], state: 'Edo', region: 'South-South', languageCode: 'pcm', languageName: 'Pidgin / Edo', dialect: 'Edo (Bini) & Pidgin' },
  { keys: ['cross river', 'calabar', 'ikom', 'ogoja'], state: 'Cross River', region: 'South-South', languageCode: 'pcm', languageName: 'Pidgin / Efik', dialect: 'Efik & Pidgin' },
  { keys: ['akwa ibom', 'uyo', 'eket', 'ikot ekpene'], state: 'Akwa Ibom', region: 'South-South', languageCode: 'pcm', languageName: 'Pidgin / Ibibio', dialect: 'Ibibio & Pidgin' },
];

const GREETINGS_BY_CODE = {
  ha: 'Barka da zuwa! Za mu taimaka maka da yanayin gona da lafiyar shuka.',
  yo: 'Ẹ káàbọ̀! A ó ṣe ìrànlọ́wọ́ fún oko rẹ pẹ̀lú ojú-ọjọ́ àti ìlera ohun ọ̀gbìn.',
  ig: 'Nnọọ! Anyị ga-enyere gị aka n’ịhụ ihu igwe na ahụike ihe ọkụkụ gị.',
  pcm: 'How far, welcome! We go help you track your farm weather and crop health well well.',
  kr: 'Barka! Kəla nəm-cida-a nəm-kəriwa-a kəlanzə-be ruyi.',
  ff: 'A jaɓɓaama! Min mballitay maa e ngonka gese e cellal aawdi.',
  tiv: 'Msugh! Se wase u sha kwagh u ahumbe man mkpeyol u iyiav you.',
  nupe: 'Barka be! Yi ga lá àláfíà nàwò gona to eko nà yi.',
  ebira: 'Ozóza! Yí ma wẹ́ẹ̀ rị́ ẹ̀tọ́ọ́-ẹ̀jị̀ àtị́ ìlera ohun ọ̀gbìn rẹ.',
};

export function detectNigerianLanguage(location = '') {
  const norm = String(location || '').trim().toLowerCase();
  if (!norm) {
    return { detected: false, state: null, region: null, languageCode: 'en', languageName: 'English', dialect: null, greeting: null };
  }

  for (const entry of NIGERIAN_STATE_MAP) {
    if (entry.keys.some((k) => norm.includes(k))) {
      return {
        detected: true,
        state: entry.state,
        region: entry.region,
        languageCode: entry.languageCode,
        languageName: entry.languageName,
        dialect: entry.dialect,
        greeting: GREETINGS_BY_CODE[entry.languageCode] || GREETINGS_BY_CODE.pcm,
      };
    }
  }

  return { detected: false, state: null, region: null, languageCode: 'en', languageName: 'English', dialect: null, greeting: null };
}

// Backwards-compatible helper for Northern Hausa callers/tests
export function detectNorthernHausa(location = '') {
  const res = detectNigerianLanguage(location);
  const isNorthern = res.detected && ['North-West', 'North-East', 'North-Central'].includes(res.region);
  return {
    isNorthern,
    state: isNorthern ? res.state : null,
    dialect: isNorthern ? res.dialect : null,
    greeting: isNorthern ? res.greeting : null,
    languageCode: res.languageCode,
    languageName: res.languageName,
  };
}

export const UI_TRANSLATIONS = {
  en: {
    farmRegTitle: 'Register Farmer & Farm',
    farmSubmit: 'Register Farm →',
    insightsTitle: 'Crop Health & Suitability',
    obsTitle: 'Field Observation Navigator',
    takeMeThere: 'Take Me There (GPS)',
    simWalkStep: 'Simulate Walk Step',
    markResolved: 'Mark Resolved',
  },
  ha: {
    farmRegTitle: 'Yi Rajistar Manomi da Gona',
    farmSubmit: 'Ajiye Rajistar Gona →',
    insightsTitle: 'Lafiyar Shuka da Yanayi',
    obsTitle: 'Jagoran Duban Gona (GPS)',
    takeMeThere: 'Kai Ni Wurin (GPS)',
    simWalkStep: 'Gwada Tafiya Mataki',
    markResolved: 'An Magance',
  },
  yo: {
    farmRegTitle: 'Forúkọsílẹ̀ Àgbẹ̀ àti Oko',
    farmSubmit: 'Fi Oko Sílẹ̀ →',
    insightsTitle: 'Ìlera Ohun Ọ̀gbìn & Ojú-Ọjọ́',
    obsTitle: 'Atọ́nà Àkíyèsí Oko (GPS)',
    takeMeThere: 'Mú Mi Lọ Síbẹ̀ (GPS)',
    simWalkStep: 'Ṣàpẹẹrẹ Ìṣísẹ̀',
    markResolved: 'Ti Yanjú',
  },
  ig: {
    farmRegTitle: 'Debanye Aha Onye Ọrụ Ugbo & Ugbo',
    farmSubmit: 'Chekwaa Ndebanye Ugbo →',
    insightsTitle: 'Ahụike Ihe Ọkụkụ & Ihu Igwe',
    obsTitle: 'Ntụziaka Nleba Anya Ugbo (GPS)',
    takeMeThere: 'Kpọga M Ebe Ahụ (GPS)',
    simWalkStep: 'Nwalee Nzọụkwụ Ije',
    markResolved: 'Edoziela Ya',
  },
  pcm: {
    farmRegTitle: 'Register Farmer & Farm',
    farmSubmit: 'Save Farm Registration →',
    insightsTitle: 'Crop Health & Weather Report',
    obsTitle: 'Farm Problem Locator (GPS)',
    takeMeThere: 'Carry Me Go There (GPS)',
    simWalkStep: 'Test Waka Step',
    markResolved: 'Don Solve Am',
  },
  kr: {
    farmRegTitle: 'Nəm-cida-a Kəla-a Ruyi',
    farmSubmit: 'Kəla-a Gənatə →',
    insightsTitle: 'Nəm-kəriwa Kəla-a Səma-a',
    obsTitle: 'Nəm-kururi Kəlanzə-be (GPS)',
    takeMeThere: 'Na-dəro Yayi (GPS)',
    simWalkStep: 'Tafiya Gwada',
    markResolved: 'Tamowono',
  },
  ff: {
    farmRegTitle: 'Winndito Demoowo e Ngesa',
    farmSubmit: 'Danndu Winnditaare Ngesa →',
    insightsTitle: 'Cellal Aawdi e Ngonka Weeyo',
    obsTitle: 'Ardiiɗo Yiylaade Ngesa (GPS)',
    takeMeThere: 'Yahru Mi Too (GPS)',
    simWalkStep: 'Etto Yaadu',
    markResolved: 'Humpitii',
  },
  tiv: {
    farmRegTitle: 'Ngeren Or-sule man Sule',
    farmSubmit: 'Koso Ngeren u Sule →',
    insightsTitle: 'Mkpeyol u Iyiav man Ahumbe',
    obsTitle: 'Or-tesen u Nengen Sule (GPS)',
    takeMeThere: 'Za a Mo Yô (GPS)',
    simWalkStep: 'Kar Zende',
    markResolved: 'Sôr Ve',
  },
  nupe: {
    farmRegTitle: 'Kà Sunna Gona-tso to Gona',
    farmSubmit: 'Kà Gona Sà →',
    insightsTitle: 'Àláfíà Nàwò to Eko',
    obsTitle: 'Kà-wú Gona-bo (GPS)',
    takeMeThere: 'Lá Mi Lọ Bọ̀ (GPS)',
    simWalkStep: 'Gwada Zà',
    markResolved: 'À Kà Yá',
  },
  ebira: {
    farmRegTitle: 'Kọ̀ Orúkọ Agbẹ̀ àti Oko',
    farmSubmit: 'Fipamọ́ Oko →',
    insightsTitle: 'Ìlera Ohun Ọ̀gbìn & Ojú-Ọjọ́',
    obsTitle: 'Atọ́nà Oko (GPS)',
    takeMeThere: 'Mú Mi Lọ (GPS)',
    simWalkStep: 'Ṣe Àpẹẹrẹ',
    markResolved: 'Ti Parí',
  },
};
