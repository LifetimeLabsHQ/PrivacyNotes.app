/**
 * ZA: towns of 5,000 people or more with their region and postal codes
 * (GeoNames, CC BY 4.0, adapted), and given and family names (Wikidata,
 * CC0). Built by tools/build-persona-countries.mjs; generated, do not edit by
 * hand. Spec: docs/contrib/personas.md (section 16)
 */

/** One town per line: name, region, postal codes (comma-separated), and the
 *  language region where the country has several. */
export const TOWNS = `Johannesburg|Gauteng|2000,2023,2054,2100,2124,2154
Cape Town|Western Cape|7100,7455,7560,7780,7880,8002
Durban|KwaZulu-Natal|3611,4013,4027,4056,4068,4091
Pretoria|Gauteng|0002,0024,0050,0082,0135,0161
Soweto|Gauteng|1803,1804,1808,1809
Soshanguve|Gauteng|0152,0164
Pietermaritzburg|KwaZulu-Natal|3200,3205,3210,3217,3226,3276
Benoni|Gauteng|1501,1504,1508,1514,1518,1524
Bloemfontein|Free State|9300,9306,9312,9321,9326,9356
East London|Eastern Cape|5201,5208,5213,5219,5253,5272
Vereeniging|Gauteng|1904,1929,1934,1937,1940,1942
Boksburg|Gauteng|1446,1461,1464,1469,1472,1478
Welkom|Free State|9438,9460,9463,9467,9470,9473
Newcastle|KwaZulu-Natal|2940,2941,2944,2950,2954,2958
Krugersdorp|Gauteng|1718,1742,1745,1748,1752,1775
Rustenburg|North West|0202,0305,0313,0331,0340,0349
Randburg|Gauteng|2032,2167,2170,2194
Roodepoort|Gauteng|1714,1724,1728,1731,1733,1736
Botshabelo|Free State|9781,9782,9785,9788,9789
Brakpan|Gauteng|1540,1542,1544,1547,1549,1552
Germiston|Gauteng|1401,1405,1411,1416,1420,1428
Richards Bay|KwaZulu-Natal|3900,3902,3903,3904
Vanderbijlpark|Gauteng|1900,1902,1905,1908,1911,1915
Paarl|Western Cape|7622,7623,7625,7630,7655,7680
Centurion|Gauteng|0014,0046,0051,0157,0163,0171
Klerksdorp|North West|2571,2572,2574,2575,2577,2578
Somerset West|Western Cape|7110,7130,7131,7133,7134,7135
Mdantsane|Eastern Cape|5221
Middelburg|Mpumalanga|1065,1066,1069,1070,1079,1111
George|Western Cape|6529,6534,6536,6538,6541,6560
Carletonville|Gauteng|2495,2499,2502,2507,2509,2516
Potchefstroom|North West|2520,2522,2525,2528,2530,2533
Westonaria|Gauteng|1772,1779,1781,1784,1786,1788
Vryheid|KwaZulu-Natal|3002,3102,3105,3114,3120,3150
Pinetown|KwaZulu-Natal|3600,3604,3609,3616,3621,3650
Ladysmith|KwaZulu-Natal|2900,3370,3373,3375,3378,3382
eMbalenhle|Mpumalanga|2285
Kimberley|Northern Cape|8300,8303,8325,8345,8360,8700
Nigel|Gauteng|1490,1491,1492,1494,1495,1496
Motherwell|Eastern Cape|6211
Sasolburg|Free State|1946,1947,1948,1949,9580
Randfontein|Gauteng|1759,1760,1763,1765,1766,1767
Worcester|Western Cape|6845,6851,6853,6855,6857,6861
Virginia|Free State|9430,9431,9432,9435,9437,9439
Brits|North West|0189,0232,0253,0260,0267,0273
Alberton|Gauteng|1447,1449,1452,1454,1456,1458
Queenstown|Eastern Cape|5319,5320,5321,5322,5328,5330
Kroonstad|Free State|9499,9501,9503,9505
Hammanskraal|North West|0400,0404,0413,0426,0429,0432
Mabopane|Gauteng|0190,0192,0197,0207,0212,0215
Orkney|North West|2619,2620,2621,2624,2625,2626
Phalaborwa|Limpopo|1390,1391,1392,1393,1394,1395
Thohoyandou|Limpopo|0929,0952,0959
Tokoza|Gauteng|1426,1427
Standerton|Mpumalanga|2425,2429,2431,2432,2434,2435
Ermelo|Mpumalanga|2330,2333,2337,2341,2352,2356
Stellenbosch|Western Cape|7600,7602,7604,7607,7611,7613
Stilfontein|North West|2551,2552,2553,2554,2556,2560
Delmas|Mpumalanga|2210,2211,2213
Grahamstown|Eastern Cape|5805,6139,6141,6142,6145,6146
Bethlehem|Free State|9700,9701,9702,9703,9704,9705
Ga-Rankuwa|North West|0208
Louis Trichardt|Limpopo|0901,0917,0923,0935,0940,0949
Heidelberg|Gauteng|1439,1440,1441,1442,1443,1444
Dundee|KwaZulu-Natal|3000,3003,3004,3006,3016,3017
Piet Retief|Mpumalanga|2380,2382,2384,2385,2387,2388
Phuthaditjhaba|Free State|9866,9869
Atlantis|Western Cape|7304,7348,7349,7350,7353,7354
Mossel Bay|Western Cape|6501,6503,6504,6506,6507,6510
Mafikeng|North West|0357,2745,2751,2766,2769,2855
Odendaalsrus|Free State|9476,9480,9483
Oudtshoorn|Western Cape|6623,6624,6628,6632,6633,6650
Bethal|Mpumalanga|2309,2311,2312,2320
Thaba Nchu|Free State|9783,9784,9790
Bothaville|Free State|9660,9661,9663
Upington|Northern Cape|8801,8806,8808,8810,8815,8818
Parys|Free State|9585
Schweizer-Reneke|North West|2775,2780,2786
Knysna|Western Cape|6570,6571,6576,6580,6583
Saldanha|Western Cape|7382,7395
Barberton|Mpumalanga|1300,1303,1307,1309
Lichtenburg|North West|2730,2740,2741,2743,2754,2755
Tongaat|KwaZulu-Natal|4380,4390,4400,4402,4404,4406
Graaff Reinet|Eastern Cape|6280,6281,6286
Fochville|North West|2515
Kokstad|KwaZulu-Natal|3237,4685,4693,4700,4706,4710
Fort Beaufort|Eastern Cape|5720,5730
Ekangala|Gauteng|1021
Kraaifontein|Western Cape|7570
Hermanus|Western Cape|7200,7201,7202,7210
Vryburg|North West|8474,8478,8484,8603,8615,8622
Wellington|Western Cape|7655,7656
Viljoenskroon|Free State|9520,9521
Durbanville|Western Cape|7550
Butterworth|Eastern Cape|4960,4961,4963,4968,5013
Port Shepstone|KwaZulu-Natal|4226,4240,4242,4246,4249,4251
Letlhabile|North West|0264
Lydenburg|Mpumalanga|1120,1122,1123,1126
Ficksburg|Free State|9730,9732
Wolmaransstad|North West|2630
Edenvale|Gauteng|1609,1611,1612,1613,1614,1645
Kuils River|Western Cape|7580,7581,7582
Balfour|Mpumalanga|2410
Vredenburg|Western Cape|7375,7380,7381,7382,7390
Beaufort West|Western Cape|6940,6950,6970,6973
Aliwal North|Eastern Cape|9750,9752,9754
Siyabuswa|Mpumalanga|0462,0469,0475,0477,0494,0495
Cradock|Eastern Cape|5365,5870,5880,5881,5882,5883
Volksrust|Mpumalanga|2465,2470,2471,2491
Malmesbury|Western Cape|7300,7302,7303,7305,7306,7307
Wesselsbron|Free State|9680,9682
Ceres|Western Cape|6835,6836,6837,6838,6840
Bronkhorstspruit|Gauteng|1020,1021,1022,1025,1026,1027
Despatch|Eastern Cape|6220
Senekal|Free State|9485,9600
Leslie|Mpumalanga|2265
Plettenberg Bay|Western Cape|6600,6602,6603,6604,6605,6606
Mandeni|KwaZulu-Natal|3802
Grabouw|Western Cape|7160,7171,7180
Giyani|Limpopo|0826,0834,0842,0858,0932,0983
Muizenberg|Western Cape|7945,7946
Stutterheim|Eastern Cape|4930,4934,4935
Humansdorp|Eastern Cape|6300,6302,6304,6307,6310,6313
Theunissen|Free State|9410,9414
Thabazimbi|Limpopo|0319,0362,0381,0383,0386,0486
Margate|KwaZulu-Natal|4275,4276,4277,4278,4280,4281
Cullinan|Gauteng|1002,1003,1004,1005
Whittlesea|Eastern Cape|5360,5362,5364,5630
Acornhoek|Limpopo|1227,1360,1361,1365,1367,1370
Bloemhof|North West|2660,2661,2662
Harrismith|Free State|3372,9880,9882,9883,9885
Robertson|Western Cape|6705,6707
Mtubatuba|KwaZulu-Natal|3925,3930,3935,3936,3940
Empangeni|KwaZulu-Natal|3875,3879,3881,3884,3900,3920
Heilbron|Free State|9650
Jeffreys Bay|Eastern Cape|6330,6331,6332
Howick|KwaZulu-Natal|3224,3244,3248,3265,3275,3299
Richmond|KwaZulu-Natal|3780,3781,7090
De Aar|Northern Cape|7000,8780
Ulundi|KwaZulu-Natal|3838
Allanridge|Free State|9490,9492
Frankfort|Free State|9830
Port Alfred|Eastern Cape|6170,6171,6172,6173
Ladybrand|Free State|9745,9746,9748
Postmasburg|Northern Cape|8420,8423,8426,8445
Shakaskraal|KwaZulu-Natal|4430
Hendrina|Mpumalanga|1098
Hartbeespoort|North West|0216
Ventersdorp|North West|2710,2712
Estcourt|KwaZulu-Natal|3280,3300,3301,3312,3313,3325
White River|Mpumalanga|1240,1245,1256
Lady Frere|Eastern Cape|5341,5410,5412,5415,5416,5418
Duiwelskloof|Limpopo|0815
Reitz|Free State|9810
Scottburgh|KwaZulu-Natal|4180,4181,4182,4183,4184,4185
Itsoseng|North West|2717,2744
Gonubie|Eastern Cape|5257,5258
Marikana|North West|0317
Koster|North West|0348,0369
Deneysville|Free State|1932
Greytown|KwaZulu-Natal|3236,3249,3250,3258,3262,3268
Somerset East|Eastern Cape|5850
Hartbeesfontein|North West|2600
Ottosdal|North West|2610
Vredendal|Western Cape|8146,8151,8207
Mooi River|KwaZulu-Natal|3300
Vrede|Free State|9835
Glencoe|KwaZulu-Natal|2930
Swellendam|Western Cape|6740,6742,6743
Villiers|Free State|9840
Coligny|North West|2725,2726,2727
Komatipoort|Mpumalanga|1341,1342,1343,1344,1345
Secunda|Mpumalanga|2300,2301,2302
Carolina|Mpumalanga|1185
Belfast|Mpumalanga|1100,1101,1121,1151,1192,1194
Franschhoek|Western Cape|7690,7691
Vaalwater|Limpopo|0537
Riversdale|Western Cape|6670,6671
Burgersdorp|Eastern Cape|9744
Zeerust|North West|2851,2867,2881,2884,2887,2890
Sabie|Mpumalanga|1260,1290
Zastron|Free State|9945,9950,9951
Bredasdorp|Western Cape|7281,7282,7283,7285,7287
Marquard|Free State|9610
Kriel|Mpumalanga|2231,2271,2272,2275,2276
Montagu|Western Cape|6720
Alice|Eastern Cape|5700,5701,5702,5703,5705,5706
Groot-Brakrivier|Western Cape|6525
Warrenton|Northern Cape|8530,8532
Eshowe|KwaZulu-Natal|3814,3815,3816,3817,3820,3830
Vredefort|Free State|9595
Tzaneen|Limpopo|0850,0854,0859,0863,0871,0873
Breyten|Mpumalanga|2330
Winburg|Free State|9420,9421
Caledon|Western Cape|7185,7230,7232
Koppies|Free State|9540
Leeudoringstad|North West|2640
Makwassie|North West|2650
Ashton|Western Cape|6715
Cala|Eastern Cape|5455
Malamulele|Limpopo|0831,0833,0953,0981,0997,0998
Fouriesburg|Free State|9725
Moorreesburg|Western Cape|7310,7312
Rondebosch|Western Cape|7700
Matatiele|KwaZulu-Natal|4730,4731
Piketberg|Western Cape|7320,7321,7323,7335,8100,8110
Adelaide|Eastern Cape|5760
Namakgale|Limpopo|1397
Wolseley|Western Cape|6830
Claremont|Western Cape|7708,7740
Lindley|Free State|9630
Hankey|Eastern Cape|6350
Molteno|Eastern Cape|5500
Melkbosstrand|Western Cape|7440,7441
Ventersburg|Free State|9450
Jan Kempdorp|North West|8534,8535,8550,8553,8560
Thulamahashe|Mpumalanga|1365,1366,1369
Velddrif|Western Cape|7365
Sannieshof|North West|2760
Warden|Free State|9890
Prince Albert|Western Cape|6932
Paulpietersburg|KwaZulu-Natal|3180,3185
Ga-Kgapane|Limpopo|0862
Mogwase|North West|0195,0371,0379,0388,0396,0397
Delareyville|North West|2718,2747,2748,2771,2772,2776
Swartruggens|North West|2835
Maclear|Eastern Cape|5480,5481,5483
Darling|Western Cape|7351
Koffiefontein|Free State|9986,9987
Colesberg|Northern Cape|9795,9797,9922
Dordrecht|Eastern Cape|5420,5435,5436
Flagstaff|Eastern Cape|4810,4811,4812,4813,4814,4821
Evander|Mpumalanga|2260,2266,2270,2284,2285
Bochum|Limpopo|0718,0790,0807,0828,0849
Barkly East|Eastern Cape|9786,9787
Mount Frere|Eastern Cape|5086,5088,5090,5092,5094,5096
Barkly West|Northern Cape|8375,8376,8377
Devon|Gauteng|2260
Wepener|Free State|9944
Harding|KwaZulu-Natal|4643,4680,4681,4684,4687,4688
Dewetsdorp|Free State|9940
Hertzogville|Free State|9482
Prieska|Northern Cape|8930,8940
Bonnievale|Western Cape|6741
Tulbagh|Western Cape|6820,6821
Cofimvaba|Eastern Cape|5329,5331,5375,5377,5380,5381
Bedford|Eastern Cape|5780
Springbok|Northern Cape|8240,8241,8242,8247,8251,8282
Dannhauser|KwaZulu-Natal|3080
Boshof|Free State|8340
Kirkwood|Eastern Cape|6120,6121,6125
Daniëlskuil|Northern Cape|8405
Petrusburg|Free State|9932,9936
Sedgefield|Western Cape|6573
Inanda|KwaZulu-Natal|4310
Ritchie|Northern Cape|8701
Langebaan|Western Cape|7357
Kestell|Free State|9860
Touwsrivier|Western Cape|6880
Komga|Eastern Cape|4950
Hluvukani|Limpopo|1362,1363,1364
Bizana|Eastern Cape|4800,4802,4803,4804
Kakamas|Northern Cape|8870,8873,8874
Indwe|Eastern Cape|5445
Melmoth|KwaZulu-Natal|3835,3837,3850,3857
Willowmore|Eastern Cape|6446,6447,6451,6452,6454
Clanwilliam|Western Cape|8120,8138
Nongoma|KwaZulu-Natal|3836,3866,3934,3938
Kuruman|Northern Cape|8460,8461,8466,8468,8470
Cathcart|Eastern Cape|5310
Rouxville|Free State|9958
Maluti|Eastern Cape|4740,4742
Steynsburg|Eastern Cape|5920
Citrusdal|Western Cape|7340
Sterkstroom|Eastern Cape|5425
Aberdeen|Eastern Cape|6270
Ladismith|Western Cape|6655,6656,6690
Kwamhlanga|Gauteng|1022,1023
Utrecht|KwaZulu-Natal|2980
Porterville|Western Cape|6810,6811,6812
Lady Grey|Eastern Cape|9755
Victoria West|Northern Cape|7070,7071
Wakkerstroom|Mpumalanga|2480
Prince Alfred Hamlet|Western Cape|6835,6840
Calvinia|Northern Cape|8190,8191,8193
Stilbaai|Western Cape|6674
Walkerville|Gauteng|1876
Kleinmond|Western Cape|7141,7195,7196
Tweeling|Free State|9820
Edenburg|Free State|9908
Colenso|KwaZulu-Natal|3360
Clarens|Free State|9707
Albertina|Western Cape|6695,6696
Burgersfort|Mpumalanga|1085,1160
Bathurst|Eastern Cape|6166
Vanrhynsdorp|Western Cape|8170
Addo|Eastern Cape|6105,6107,6109,6115
Klawer|Western Cape|8145,8147
Hopefield|Western Cape|7355
Lusikisiki|Eastern Cape|4820,4822,4824,4825,4828
Paul Roux|Free State|9800
Tarkastad|Eastern Cape|5370
Winterton|KwaZulu-Natal|3331,3340,3341,3342
Constantia|Western Cape|7806
Port Edward|KwaZulu-Natal|4295
Jagersfontein|Free State|9974
Tsolo|Eastern Cape|5170,5171,5174
Cookhouse|Eastern Cape|5820,5821,5824,5830
Laingsburg|Western Cape|6901
Jansenville|Eastern Cape|6265
Paterson|Eastern Cape|6130,6131
Nqutu|KwaZulu-Natal|3005,3007,3135,3137
Dealesville|Free State|9348
Mount Ayliff|Eastern Cape|4735,4736,4737,4738
Trompsburg|Free State|9913
Patensie|Eastern Cape|6335
Riviersonderend|Western Cape|7250,7252
Lutzville|Western Cape|8149
Oranjeville|Free State|1995
Venterstad|Eastern Cape|9798
Qumbu|Eastern Cape|5180,5181,5183,5185,5187,5189
Reddersburg|Free State|9904
Carnarvon|Northern Cape|8922,8925
Smithfield|Free State|9966
Peddie|Eastern Cape|5612,5643,5644,5645
Libode|Eastern Cape|5160,5161,5162,5163
Uniondale|Western Cape|6460,6462,6463,6466,6467,6480
Pearston|Eastern Cape|5860
Newlands|Western Cape|7700
Cato Ridge|KwaZulu-Natal|3680
Calitzdorp|Western Cape|6660
Hazyview|Mpumalanga|1240,1246,1253`;
export const WOMEN = 'Michelle|Amanda|Jessica|Karen|Candice|Nicole|Linda|Wendy|Claire|Megan|Karin|Sandra|Lauren|Leigh|Kim|Jennifer|Samantha|Robyn|Natasha|Kate|Sarah|Susan|Christine|Kelly|Melissa|Lee|Patricia|Mary|Bianca|Elizabeth|Angela|Lerato|Rachel|Cindy|Hannah|Frances|Monique|Isabella|Kirsten|Nozipho|Andrea|Carina|Nadia|Jane|Caroline|Mandisa|Faith|Dawn|Taryn|Carla|Olivia|Dianne|Rebecca|Dominique|Stephanie|Anne|Ann|Mbali|Jenna|Jade|Diana|Louise|Brenda|Denise|Liezel|Simone|Annelie|Hazel|Precious|Natalie|Margaret|Kayla|Christina|Pamela|Marianne|Antoinette|Laura|Lara|Marlene|Jill|Charlene|Zoe|Sally|Heidi|Jenny|Ruth|Connie|Rose|Erin|Michele|Amy|Charné|Chloe|Leah|Christa|Elsie|Rene|Naledi|Thandi|Barbara|Gillian|Janet|Fiona|Judith|Jana|Ingrid|Angelique|Virginia|Catherine|Deborah|Nomsa|Judy|Tracey|Lynne|Carol|Nonkululeko|Melanie|Irene|Alexandra|Sonja|Nosipho|Liza|Grace|Yvonne|Nqobile|Anna|Paula|Stacey|Diane|Mariette|Justine|Claudia|Paige|Alice|Alicia|Alison|Jacqueline|Lynette|Lucinda|Lorna|Bridget|Desiree|Elaine|Penny|Lise|Lindsay|Nomvula|Carmen|Tracy|Lindiwe';
export const MEN = 'David|Michael|Mark|Andrew|Johan|Paul|Pieter|Jacques|Chris|Peter|Ryan|Matthew|Robert|James|Daniel|Richard|Jonathan|Shaun|Grant|Ian|Justin|Johannes|Christopher|Louis|Martin|Jaco|Wayne|Neil|Gary|Kevin|François|André|Craig|George|Willem|Patrick|Alan|Jan|Dean|Thomas|Nicholas|Jason|Andries|Brian|Gavin|Bradley|Sean|Kyle|Steve|Mike|Anton|Simon|Gareth|Danie|Jacobus|Jean|Greg|Trevor|Dylan|Ashley|Deon|Warren|Stephen|Hendrik|Willie|Stefan|Pierre|Brett|Cameron|Charles|Werner|Thabo|Johann|Vincent|Piet|Marius|Brandon|William|Tony|Ben|Joseph|Calvin|Joe|Stephan|Juan|Roger|Gerhard|Christiaan|Henry|Luke|Ivan|Nick|Wesley|Adam|Robin|Oliver|Victor|Bruce|Tim|Dan|Petrus|Ricardo|Sipho|Jeremy|Morné|Rudi|Gerald|Wilhelm|Ross|Marc|Barry|Shane|Dave|Adrian|Gregory|Vusi|Nico|Brad|Philip|Frank|Dale|Lawrence|Brendon|Dirk|Chad|Brent|Norman|Jimmy|Malcolm|Samuel|Conrad|Nathan|Anthony|Robbie|Leon|Edward|Clinton|Derek|Arthur|Jannie|Jacob|Heinrich|Ruan|Gordon|Brendan|Graham|Alexander|Benjamin';
export const FAMILY: { all?: string; women?: string; men?: string } = { all: 'Smith|Botha|Williams|Jacobs|Steyn|Coetzee|Meyer|Smit|Venter|Swart|Roberts|Davids|Le Roux|Louw|Muller|Hendricks|Fourie|Kruger|Pretorius|Marais|Brown|Olivier|van der Merwe|Pienaar|Visser|Burger|Adams|Khumalo|du Plessis|Abrahams|Dlamini|Watson|Bosch|Prinsloo|Basson|Nel|Murray|Scott|Erasmus|van der Westhuizen|Johnson|Petersen|Davis|Harris|Swanepoel|Grobler|Wilson|Lewis|Jackson|Anderson|Evans|van Wyk|Dreyer|Wessels|Phillips|Strydom|Gerber|Jonker|Barnard|Moore|White|Potgieter|Kock|Cloete|Nkosi|Taylor|Ferreira|Morris|van der Walt|Snyman|Vermeulen|Kemp|Mokoena|Nell|Botes|Viljoen|Green|Robinson|Bekker|van den Berg|Clark|James|Jansen|Cooper|Van Zyl|Price|Liebenberg|du Preez|Tshabalala|Jones|Booysen|Kirsten|Mofokeng|Theron|Steenkamp|Oosthuizen|Engelbrecht|Rossouw|Pillay|Jordaan|Miller|Kriel|Cohen|Coetzer|Hall|Matthews|Richardson|Scholtz|Young|Scheepers|Ferguson|Hugo|Van Rooyen|Wood|Stewart|Mandela|Bell|Sithole|Barnes|Joubert|Spies|Thompson|Walters|George|Vorster|Van Niekerk|Ndlovu|Morgan|Janse van Rensburg|Lombard|Cilliers|Schoeman|Andrews|Terblanche|Martin|Schultz|Barrett|Thomson|Gordon|Greeff|Ackermann|Cronje|Rose|McKenzie|McCarthy|Maseko|Naidoo|Greyling|de Beer|Uys' };
/** Very well-known people's names these lists can form, as keys (no accents, no
 *  capitals): a roll that lands on one rolls again (Wikidata, CC0; section 16.3). */
export const FAMOUS = 'adam smith|alan moore|alice cooper|amy adams|andrew jackson|andrew johnson|angela davis|arthur miller|ashley young|barbara walters|bradley cooper|brian wilson|calvin harris|charles wilson|chris evans|chris martin|christiaan barnard|dan brown|dean martin|diane kruger|elizabeth taylor|gary cooper|gary moore|george thomson|gillian anderson|henry adams|henry george|henry james|henry miller|henry moore|james brown|james stewart|james watson|janet jackson|jean marais|jennifer jones|joseph mccarthy|joseph smith|joseph taylor|leon cooper|mary harris|mary robinson|melissa mccarthy|michael jackson|michael moore|michelle williams|natalie wood|neil young|pamela anderson|patrick stewart|patrick white|paul martin|peter jackson|philip anderson|philip johnson|rebecca ferguson|richard taylor|robbie williams|robert brown|robert scott|robert wilson|robin williams|roger moore|roger taylor|rose rose|samuel adams|samuel johnson|steve martin|thomas jackson|thomas moore|thomas morgan|thomas muller|thomas young|victor hugo|vincent price|william james|william jones|william morris|william phillips|william thomson';
