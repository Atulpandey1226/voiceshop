// Words the voice parser should recognise, as plain data. See docs/voice.md ("Teaching it a new word").
// In Hindi mode Chrome writes everything in Devanagari, English words included (शुगर, स्टॉक, कैंसिल).

/**
 * Word the parser uses → other ways it is heard, space separated. Devanagari or Latin, single words only.
 * Only list spellings that cannot mean anything else in a shop.
 */
export const HEARD_AS: Record<string, string> = {
  // ---- numbers ----
  one: 'वन', three: 'थ्री', four: 'फोर फ़ोर', five: 'फाइव फ़ाइव', six: 'सिक्स', seven: 'सेवन', eight: 'एट', nine: 'नाइन', ten: 'टेन',
  eleven: 'इलेवन', twelve: 'ट्वेल्व', fifteen: 'फिफ्टीन', twenty: 'ट्वेंटी ट्वेन्टी', thirty: 'थर्टी', forty: 'फोर्टी', fifty: 'फिफ्टी',
  sixty: 'सिक्सटी', seventy: 'सेवेंटी', eighty: 'एटी', ninety: 'नाइंटी', hundred: 'हंड्रेड हन्ड्रेड', thousand: 'थाउजेंड थाउजैंड',
  chhah: 'छः छह', half: 'हाफ हाफ़', quarter: 'क्वार्टर',
  // ---- units and packs ----
  kg: 'केजी किलो किलोग्राम kilos kgs', g: 'ग्राम grams gms', l: 'लीटर लिटर litres liters', ml: 'एमएल', pcs: 'पीस पीसेस नग',
  dozen: 'डजन दर्ज़न darzan darjans dozens', peti: 'पेटियां पेटियाँ petiyan petiyaan cartons कार्टन', bora: 'बोरे बोरियां बोरियाँ कट्टे कट्टा bore boriyan katte',
  box: 'बॉक्स डिब्बे डब्बे डब्बा dibbe dabbe boxes', packet: 'पैकेट पैकेट्स पैकिट पैक पाकिट paikat packit pakit',
  rs: 'रुपए रुपये रूपये रूपए रुपया रुपैया रुपीज रुपीस रुपी rupiye',
  // ---- everyday command words ----
  hatao: 'हटाओ हटाइए हटाइये hataiye', hata: 'हटा', nikalo: 'निकालो निकालिए', nikal: 'निकाल', remove: 'रिमूव', delete: 'डिलीट',
  cancel: 'कैंसिल कैंसल केंसल कैन्सिल', nahi: 'नहीं नही nahee', haan: 'हाँ हां हा', yes: 'यस येस', ok: 'ओके', no: 'नो', galat: 'ग़लत गलत',
  jodo: 'जोड़ो जोड़िए', jod: 'जोड़', add: 'ऐड एड', daalo: 'डालो डालिए', badhao: 'बढ़ाओ बढ़ाइए badhaao', badha: 'बढ़ा', batao: 'बताओ बताइए bataiye', dikhao: 'दिखाओ',
  karo: 'करो करिए कीजिए', lagao: 'लगाओ', mein: 'में मे', ji: 'जी jee', diye: 'दिए दिये', diya: 'दिया', gaya: 'गया', gaye: 'गए गये', gayi: 'गई गयी',
  aaya: 'आया', aaye: 'आए आये', aayi: 'आई आयी', bika: 'बिका', bikri: 'बिक्री', kitna: 'कितना', kitne: 'कितने', kitni: 'कितनी',
  bacha: 'बचा', bache: 'बचे', bachi: 'बची', khatam: 'खत्म ख़त्म खतम khatm', aur: 'और', bill: 'बिल', banao: 'बनाओ', total: 'टोटल', list: 'लिस्ट',
  discount: 'डिस्काउंट', cash: 'कैश नकद', card: 'कार्ड', online: 'ऑनलाइन', account: 'अकाउंट', udhaar: 'उधार उधारी', khaate: 'खाते',
  ka: 'का', ki: 'की', ke: 'के', ko: 'को', kya: 'क्या', abhi: 'अभी', aaj: 'आज', sab: 'सब', bas: 'बस', wala: 'वाला', wali: 'वाली', wale: 'वाले',
  sahi: 'सही', paisa: 'पैसा', paise: 'पैसे', hua: 'हुआ', hue: 'हुए', naya: 'नया', purana: 'पुराना', phone: 'फोन फ़ोन', google: 'गूगल', percent: 'परसेंट प्रतिशत पर्सेंट', baaki: 'बाकी बाक़ी',
  liye: 'लिए लिये', jama: 'जमा', roko: 'रोको', dam: 'दाम', rate: 'रेट', price: 'प्राइस',
  mangwana: 'मंगवाना मँगवाना', mangana: 'मंगाना मँगाना', hafte: 'हफ्ते हफ़्ते', mahine: 'महीने', pichhle: 'पिछले', kal: 'कल', zyada: 'ज्यादा ज़्यादा', sabse: 'सबसे',
  bijli: 'बिजली', kiraya: 'किराया', kharcha: 'खर्चा ख़र्चा', kharch: 'खर्च', nashta: 'नाश्ता', chai: 'चाय',
  // ---- paying ----
  payment: 'पेमेंट पेमेन्ट पैमेंट peyment paiment', qr: 'क्यूआर', scan: 'स्कैन', scanner: 'स्कैनर', code: 'कोड', paytm: 'पेटीएम', karunga: 'करूंगा करूँगा', karungi: 'करूंगी करूँगी',
  karenge: 'करेंगे', karna: 'करना', dunga: 'दूंगा दूँगा', dungi: 'दूंगी दूँगी', denge: 'देंगे', theek: 'ठीक thik', main: 'मैं', sirf: 'सिर्फ सिर्फ़',
  // ---- stock ----
  stock: 'स्टॉक स्टाक stok', update: 'अपडेट', report: 'रिपोर्ट', maal: 'माल', ginti: 'गिनती गिन्ती', count: 'काउंट',
  kharab: 'खराब ख़राब', toot: 'टूट', phoot: 'फूट', sad: 'सड़', chori: 'चोरी', expire: 'एक्सपायर एक्स्पायर', expiry: 'एक्सपायरी', damage: 'डैमेज',
  kharida: 'खरीदा ख़रीदा', chuhe: 'चूहे चूहा', wapas: 'वापस वापिस', return: 'रिटर्न', munafa: 'मुनाफा मुनाफ़ा', hisaab: 'हिसाब',
  // ---- profit, and asking what to charge ----
  fayda: 'फायदा फ़ायदा फाइदा', bachat: 'बचत', profit: 'प्रॉफिट प्रोफिट', margin: 'मार्जिन मारजिन', nuksan: 'नुकसान नुक़सान', hota: 'होता',
  rakhna: 'रखना रखनी', bechna: 'बेचना', lagana: 'लगाना', chahiye: 'चाहिए चाहिये', roz: 'रोज़ रोज', rozana: 'रोजाना रोज़ाना',
  daily: 'डेली', weekly: 'वीकली', monthly: 'मंथली', average: 'एवरेज औसत',
  // ---- running the shop: item settings, khata, wholesalers, screens ----
  item: 'आइटम आयटम', saman: 'सामान समान', naam: 'नाम', limit: 'लिमिट', alert: 'अलर्ट', kharid: 'खरीद ख़रीद', keemat: 'कीमत क़ीमत', bhav: 'भाव', ghatao: 'घटाओ घटाइए', ghata: 'घटा',
  customer: 'कस्टमर ग्राहक grahak', khata: 'खाता', wholesaler: 'होलसेलर थोकवाला व्होलसेलर holesaler wholesalers', supplier: 'सप्लायर', traders: 'ट्रेडर्स', trader: 'ट्रेडर', kholo: 'खोलो खोलिए', khol: 'खोल', open: 'ओपन', screen: 'स्क्रीन',
  kaun: 'कौन', sa: 'सा', kis: 'किस', kiska: 'किसका किसके किसकी kiske kiski', dena: 'देना', rakho: 'रखो रखिए', batana: 'बताना', hone: 'होने', settings: 'सेटिंग्स',
  // ---- English item words in Devanagari ----
  sugar: 'शुगर शूगर सुगर', milk: 'मिल्क', rice: 'राइस', salt: 'साल्ट सॉल्ट', oil: 'ऑयल ऑइल आयल', tea: 'टी', coffee: 'कॉफी कॉफ़ी', bread: 'ब्रेड', butter: 'बटर',
  cheese: 'चीज़', egg: 'एग', eggs: 'एग्स', biscuit: 'बिस्किट बिस्कुट बिस्कुट biskut biskit', chips: 'चिप्स', chocolate: 'चॉकलेट चाकलेट', toffee: 'टॉफी टॉफ़ी टाफी',
  juice: 'जूस', cold: 'कोल्ड', drink: 'ड्रिंक ड्रिंक्स', water: 'वाटर वॉटर', bottle: 'बोतल बॉटल botal', soap: 'सोप', shampoo: 'शैम्पू शैंपू शेम्पू', sauce: 'सॉस',
  jam: 'जैम', honey: 'हनी', cream: 'क्रीम', powder: 'पाउडर पावडर', brush: 'ब्रश', toothpaste: 'टूथपेस्ट', detergent: 'डिटर्जेंट', refined: 'रिफाइंड रिफाइन्ड रिफाइन',
  maggi: 'मैगी मेगी', surf: 'सर्फ', colgate: 'कोलगेट', noodles: 'नूडल्स', pasta: 'पास्ता', potato: 'पोटैटो', onion: 'अनियन', tomato: 'टोमैटो', flour: 'फ्लोर',
  // ---- brands ----
  lifebuoy: 'लाइफबॉय लाइफबॉय लाइफबाय लाईफबॉय lifeboy', lux: 'लक्स', dettol: 'डेटॉल डिटॉल', dove: 'डव', santoor: 'संतूर', cinthol: 'सिंथॉल', pears: 'पियर्स', rin: 'रिन', wheel: 'व्हील', tide: 'टाइड', ariel: 'एरियल', ghadi: 'घड़ी',
  excel: 'एक्सेल', vim: 'विम', clinic: 'क्लिनिक', plus: 'प्लस', sunsilk: 'सनसिल्क', pepsodent: 'पेप्सोडेंट', close: 'क्लोज', vaseline: 'वैसलीन', lizol: 'लाइजोल लाइज़ोल', colin: 'कोलिन', harpic: 'हार्पिक',
  nescafe: 'नेस्कैफे नेसकैफे', bru: 'ब्रू', tata: 'टाटा', red: 'रेड', label: 'लेबल', boost: 'बूस्ट', complan: 'कॉम्प्लान', kissan: 'किसान', yippee: 'यिप्पी', oreo: 'ओरियो', bourbon: 'बॉर्बन बोरबॉन', monaco: 'मोनाको', tiger: 'टाइगर',
  dairy: 'डेयरी', kitkat: 'किटकैट', munch: 'मंच', perk: 'पर्क', pepsi: 'पेप्सी', coca: 'कोका', cola: 'कोला', thums: 'थम्स', sprite: 'स्प्राइट', fanta: 'फैंटा', limca: 'लिम्का', maaza: 'माजा माज़ा', frooti: 'फ्रूटी', slice: 'स्लाइस',
  lays: 'लेज़ लेज', haldiram: 'हल्दीराम', aashirvaad: 'आशीर्वाद', fortune: 'फॉर्च्यून', amul: 'अमूल', parle: 'पारले', kurkure: 'कुरकुरे', everest: 'एवरेस्ट', odonil: 'ओडोनिल',
  battery: 'बैटरी', pen: 'पेन', pencil: 'पेंसिल', copy: 'कॉपी', ghee: 'घी', gehun: 'गेहूं गेहूँ gehu', mirch: 'मिर्च मिर्ची mirchi', moongfali: 'मूंगफली मूँगफली',
};

/** Containers that count as one packet, only between a number and an item: "do thaili doodh", "ek bottle paani". */
export const CONTAINERS =
  'thaili thaile thela थैली थैले pouch पाउच pudiya pudiyan पुड़िया bottle bottles sheeshi shishi शीशी jar जार tin टिन can कैन tube ट्यूब strip स्ट्रिप sachet सैशे';

/**
 * Different names for the same thing, comma separated. If a shop has "Cheeni", then "shakkar" and "sugar" find it without
 * the shopkeeper adding a name. Only true equivalents: a wrong pair bills the wrong item.
 */
export const SAME_ITEM: string[] = [
  'cheeni, chini, shakkar, sugar', 'chawal, chaval, rice', 'atta, aata, aate, atte, flour, gehun atta, wheat flour', 'gehun, wheat', 'maida, refined flour',
  'besan, gram flour', 'suji, sooji, rava', 'poha, chiwda, chivda', 'sabudana, sago', 'murmura, murmure, puffed rice', 'dalia, broken wheat',
  'toor dal, arhar dal, tuvar dal, tur dal, arhar', 'moong dal, mung dal', 'urad dal, black gram', 'masoor dal, red lentil',
  'kabuli chana, chole, chhole', 'rajma, kidney beans', 'soyabean badi, soya badi, soya chunks, nutri',
  'namak, salt', 'gud, gur, jaggery', 'tel, oil', 'sarson, mustard', 'moongfali, mungfali, peanut, groundnut', 'nariyal, coconut', 'til, sesame', 'soyabean, soya', 'surajmukhi, sunflower',
  'haldi, turmeric', 'dhaniya, dhania, coriander', 'jeera, zeera, cumin', 'lal mirch, red chilli', 'kali mirch, black pepper', 'hari mirch, green chilli',
  'saunf, fennel', 'ajwain, carom', 'laung, lavang, clove', 'elaichi, ilaichi, cardamom', 'dalchini, cinnamon', 'tejpatta, bay leaf', 'imli, tamarind', 'methi, fenugreek', 'hing, asafoetida',
  'doodh, dudh, milk', 'dahi, curd, yogurt', 'chaach, chhachh, mattha, buttermilk', 'makhan, butter', 'khoya, mawa', 'malai, cream',
  'anda, ande, egg, eggs', 'bread, double roti, dabal roti', 'chai patti, chai ki patti, chaipatti, tea', 'shahad, honey', 'achar, pickle', 'paani, water',
  'cold drink, thanda, soft drink', 'toffee, candy', 'biscuit, biskut', 'sauce, ketchup',
  'badam, almond', 'kaju, cashew', 'kishmish, raisin', 'akhrot, walnut', 'pista, pistachio',
  'aloo, alu, potato', 'pyaz, kanda, onion', 'tamatar, tomato', 'adrak, ginger', 'lahsun, lehsun, garlic', 'nimbu, lemon',
  'sabun, soap', 'toothpaste, manjan', 'jhadu, broom', 'pocha, mop', 'machis, matchbox, diyasalai', 'mombatti, candle', 'agarbatti, incense', 'kapoor, camphor', 'detergent powder, washing powder, kapde dhone ka powder',
  'copy, notebook', 'rubber, eraser', 'kainchi, scissors', 'lifafa, envelope', 'gond, gum', 'keel, nail', 'taala, lock', 'pech, screw',
];
