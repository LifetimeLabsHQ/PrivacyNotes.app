/**
 * PL: towns of 5,000 people or more with their region and postal codes
 * (GeoNames, CC BY 4.0, adapted), and given and family names (Wikidata,
 * CC0). Built by tools/build-persona-countries.mjs; generated, do not edit by
 * hand. Spec: docs/contrib/personas.md (section 16)
 */

/** One town per line: name, region, postal codes (comma-separated), and the
 *  language region where the country has several. */
export const TOWNS = `Kraków|Lesser Poland|30-001,30-313,30-611,31-011,31-320,31-644
Wrocław|Lower Silesia|50-001,50-304,51-051,51-684,53-144,53-661
Łódź|Łódź Voivodeship|90-001,90-525,91-213,91-867,93-010,93-491
Poznań|Greater Poland|60-001,60-347,60-632,61-031,61-387,61-652
Gdańsk|Pomerania|80-001,80-140,80-286,80-399,80-561,80-757
Szczecin|West Pomerania|70-001,70-403,70-725,71-065,71-340,71-662
Lublin|Lublin|20-001,20-109,20-278,20-410,20-535,20-733
Bydgoszcz|Kujawsko-Pomorskie|85-000,85-121,85-309,85-429,85-566,85-763
Białystok|Podlasie|15-001,15-142,15-267,15-424,15-587,15-740
Katowice|Silesia|40-001,40-119,40-301,40-485,40-620,40-733
Gdynia|Pomerania|80-008,81-112,81-217,81-348,81-439,81-556
Częstochowa|Silesia|42-130,42-207,42-215,42-218,42-226,42-271
Sosnowiec|Silesia|41-200,41-205,41-209,41-214,41-216,41-218
Radom|Mazovia|26-600,26-603,26-606,26-611,26-614,26-617
Gliwice|Silesia|44-100,44-105,44-110,44-114,44-121,44-145
Rzeszów|Subcarpathia|35-001,35-056,35-113,35-224,35-317,35-600
Toruń|Kujawsko-Pomorskie|87-100,87-105,87-110,87-114,87-118,87-124
Kielce|Świętokrzyskie|25-002,25-141,25-330,25-426,25-552,25-677
Zabrze|Silesia|41-800,41-803,41-807,41-810,41-813,41-817
Bytom|Silesia|41-900,41-905,41-907,41-909,41-914,41-933
Olsztyn|Warmia-Masuria|10-003,10-130,10-256,10-413,10-575,10-706
Ruda Śląska|Silesia|41-700,41-704,41-706,41-708,41-710,41-712
Rybnik|Silesia|41-273,44-200,44-206,44-213,44-247,44-273
Tychy|Silesia|43-100,43-109,43-110
Opole|Opole Voivodeship|45-001,45-129,45-353,45-514,45-634,45-766
Elbląg|Warmia-Masuria|82-300,82-302,82-308,82-310,82-312,82-314
Płock|Mazovia|09-400,09-402,09-405,09-408,09-410,09-418
Wałbrzych|Lower Silesia|58-206,58-301,58-304,58-308,58-316,58-506
Włocławek|Kujawsko-Pomorskie|87-800
Zielona Góra|Lubusz|65-001,65-076,65-182,65-327,65-423,65-609
Tarnów|Lesser Poland|33-100,33-101,33-102,33-103,33-104,33-110
Dąbrowa Górnicza|Silesia|41-300,41-303,42-520,42-522,42-524,42-525
Gorzów Wielkopolski|Lubusz|66-400
Chorzów|Silesia|41-500,41-503,41-505,41-507,41-516,41-518
Kalisz|Greater Poland|62-800
Koszalin|West Pomerania|75-001,75-206,75-356,75-453,75-609,75-699
Legnica|Lower Silesia|52-220,59-205,59-210,59-212,59-217,59-222
Słupsk|Pomerania|76-200,76-206,76-248,76-270,77-320
Jaworzno|Silesia|43-600,43-602,43-603,43-606,43-607,43-608
Jastrzębie Zdrój|Silesia|44-268,44-330,44-335,44-336,44-337,44-338
Grudziądz|Kujawsko-Pomorskie|86-300
Nowy Sącz|Lesser Poland|33-300
Konin|Greater Poland|62-500,62-510
Piotrków Trybunalski|Łódź Voivodeship|97-300
Inowrocław|Kujawsko-Pomorskie|88-100
Lubin|Lower Silesia|56-300,59-140,59-300,59-301,59-305,59-330
Jelenia Góra|Lower Silesia|58-500,58-506,58-560,58-570
Siedlce|Mazovia|08-110
Piła|Greater Poland|64-920
Ostrowiec Świętokrzyski|Świętokrzyskie|27-400
Siemianowice Śląskie|Silesia|40-151,41-100,41-101,41-103,41-106,41-946
Ostrów Wielkopolski|Greater Poland|63-400,63-401
Mysłowice|Silesia|41-400
Stargard|West Pomerania|73-102,73-110
Pabianice|Łódź Voivodeship|92-200,95-200,95-202,95-203,95-205,95-207
Gniezno|Greater Poland|61-200,62-000,62-200,62-201,62-204,62-220
Suwałki|Podlasie|16-400,16-401,16-402,16-431
Tomaszów Mazowiecki|Łódź Voivodeship|97-200,97-201,97-202,97-203,97-204
Przemyśl|Subcarpathia|37-700
Stalowa Wola|Subcarpathia|37-450,37-464
Zamość|Lublin|22-240,22-400,22-402,22-403,22-405,22-406
Kędzierzyn-Koźle|Opole Voivodeship|47-200,47-205,47-220,47-223,47-224,47-230
Głogów|Lower Silesia|67-200
Leszno|Greater Poland|64-100
Żory|Silesia|44-240,44-241,44-244,44-245,44-247
Bełchatów|Łódź Voivodeship|97-400,97-402,97-405,97-406,97-407,97-408
Łomża|Podlasie|18-400
Tarnowskie Góry|Silesia|42-069,42-600,42-605,42-609,42-612,42-680
Świdnica|Lower Silesia|58-100,58-105,58-130,58-150,58-160
Chełm|Lublin|22-100
Tczew|Pomerania|83-110
Piekary Śląskie|Silesia|41-940,41-943,41-945,41-947,41-948,41-954
Mielec|Subcarpathia|38-300,39-000,39-300,39-301,39-302,39-309
Racibórz|Silesia|47-400,47-401,47-402,47-403
Będzin|Silesia|42-500,42-504,42-506
Zgierz|Łódź Voivodeship|90-100,91-100,95-100,95-102,95-105,95-110
Biała Podlaska|Lublin|21-500
Ełk|Warmia-Masuria|19-300
Świętochłowice|Silesia|41-600,41-603,41-605,41-608
Pruszków|Mazovia|05-800
Ostrołęka|Mazovia|07-401,07-409,07-410,07-417
Starachowice|Świętokrzyskie|27-200,27-500
Zawiercie|Silesia|42-400,42-401,42-403,42-431
Legionowo|Mazovia|05-101,05-118,05-119,05-120
Tarnobrzeg|Subcarpathia|39-400
Puławy|Lublin|24-100
Wodzisław Śląski|Silesia|44-300,44-304,44-307,44-310,44-313,44-373
Skarżysko-Kamienna|Świętokrzyskie|26-100,26-110,26-111,26-112,26-113,26-114
Skierniewice|Łódź Voivodeship|96-100,96-101,96-102,96-103,96-104,96-105
Kutno|Łódź Voivodeship|99-300,99-302
Krosno|Subcarpathia|38-400,38-401,38-402,38-404,38-411,39-400
Dębica|Subcarpathia|39-200
Nysa|Opole Voivodeship|48-300,48-303,48-304
Starogard Gdański|Pomerania|83-200
Wejherowo|Pomerania|84-200
Ciechanów|Mazovia|06-400,06-401,06-409,06-410,06-413
Rumia|Pomerania|84-230
Radomsko|Łódź Voivodeship|97-500
Zduńska Wola|Łódź Voivodeship|98-200,98-220,98-222,98-231
Sieradz|Łódź Voivodeship|98-200
Kołobrzeg|West Pomerania|78-100,78-102,78-103,78-104,78-107
Otwock|Mazovia|05-400
Żyrardów|Mazovia|96-300
Świnoujście|West Pomerania|72-600,72-602,72-603,72-605,73-603
Bolesławiec|Lower Silesia|59-700,59-701,59-702,59-703
Nowa Sól|Lubusz|67-100,68-100
Świdnik|Lublin|21-047
Chrzanów|Lesser Poland|32-500,32-501,32-502,32-503
Knurów|Silesia|44-190,44-191,44-193,44-194,44-196
Sanok|Subcarpathia|38-500
Mikołów|Silesia|43-190
Chojnice|Pomerania|89-600
Żary|Lubusz|68-200
Szczecinek|West Pomerania|78-400
Sochaczew|Mazovia|96-500
Brzeg|Opole Voivodeship|49-030,49-300,49-304,49-305,49-306
Jasło|Subcarpathia|38-200,38-201,38-202
Olkusz|Lesser Poland|32-300
Kwidzyn|Pomerania|82-500,82-501,82-502,82-503,82-505
Mińsk Mazowiecki|Mazovia|05-300
Oleśnica|Lower Silesia|56-400
Malbork|Pomerania|82-103,82-200,82-224
Wołomin|Mazovia|05-200
Piaseczno|Mazovia|05-500,05-660
Kraśnik|Lublin|23-200,23-201,23-202,23-204,23-206,23-210
Cieszyn|Silesia|43-400
Jarosław|Subcarpathia|37-500,37-520,37-750
Lębork|Pomerania|84-300
Sopot|Pomerania|81-702,81-728,81-753,81-782,81-826,81-851
Czechowice-Dziedzice|Silesia|43-500,43-502
Police|West Pomerania|72-009,72-010,72-011,72-012,72-015
Czeladź|Silesia|41-250,41-253,41-254,42-500
Oświęcim|Lesser Poland|32-600
Dzierżoniów|Lower Silesia|58-200
Nowy Targ|Lesser Poland|34-400
Ostróda|Warmia-Masuria|14-100
Myszków|Silesia|42-300,42-303,43-300
Zgorzelec|Lower Silesia|59-900,59-901,59-902
Oława|Lower Silesia|55-200
Iława|Warmia-Masuria|14-200
Żywiec|Silesia|34-300
Łuków|Lublin|21-400
Śrem|Greater Poland|63-100
Giżycko|Warmia-Masuria|11-500
Łowicz|Łódź Voivodeship|99-400
Augustów|Podlasie|16-300
Turek|Greater Poland|62-700
Mława|Mazovia|06-500
Bielawa|Lower Silesia|58-260
Krotoszyn|Greater Poland|63-700
Bochnia|Lesser Poland|32-700,32-701,32-703,32-704
Swarzędz|Greater Poland|62-020
Czerwionka-Leszczyny|Silesia|44-230,44-238
Września|Greater Poland|62-300
Gorlice|Lesser Poland|33-300,38-300,38-301,38-320
Gierłoż|Warmia-Masuria|11-400
Nowy Dwór Mazowiecki|Mazovia|05-100,05-101,05-102,05-160
Kętrzyn|Warmia-Masuria|11-400,11-402,11-409,11-440
Brodnica|Kujawsko-Pomorskie|87-300,87-301,87-302,87-303
Zakopane|Lesser Poland|34-500
Biłgoraj|Lublin|23-400,23-401
Grodzisk Mazowiecki|Mazovia|05-825,05-827
Wyszków|Mazovia|07-200
Bielsk Podlaski|Podlasie|17-100
Luboń|Greater Poland|62-030
Szczytno|Warmia-Masuria|12-100
Kluczbork|Opole Voivodeship|46-200,46-201,46-203,46-230
Wałcz|West Pomerania|78-600
Świecie|Kujawsko-Pomorskie|86-100,86-105
Żagań|Lubusz|68-100
Kłodzko|Lower Silesia|57-300
Wągrowiec|Greater Poland|62-100
Jarocin|Greater Poland|63-200
Pszczyna|Silesia|43-100,43-200,43-243
Sandomierz|Świętokrzyskie|27-600
Nowa Ruda|Lower Silesia|57-400,57-401,57-402
Białogard|West Pomerania|78-200
Kościan|Greater Poland|64-000
Jawor|Lower Silesia|59-400
Lubliniec|Silesia|42-700
Skawina|Lesser Poland|30-050,32-050,32-051,32-052,32-058
Pruszcz Gdański|Pomerania|83-000
Koło|Greater Poland|62-600
Bartoszyce|Warmia-Masuria|11-200,11-201,11-204,11-205,11-206
Ząbki|Mazovia|05-091
Prudnik|Opole Voivodeship|48-200
Kościerzyna|Pomerania|82-400,83-400,84-400
Piastów|Mazovia|05-820
Świebodzice|Lower Silesia|58-160
Marki|Mazovia|05-270
Zambrów|Podlasie|18-300
Lubartów|Lublin|21-100,21-103
Grajewo|Podlasie|19-200
Ostrów Mazowiecka|Mazovia|07-300
Opoczno|Łódź Voivodeship|26-300
Goleniów|West Pomerania|72-100
Lubań|Lower Silesia|59-800
Płońsk|Mazovia|00-100,09-100,09-101,09-102
Hajnówka|Podlasie|17-200
Łaziska Górne|Silesia|43-170,43-173
Mrągowo|Warmia-Masuria|11-700
Andrychów|Lesser Poland|34-120
Rydułtowy|Silesia|44-280,44-286
Świebodzin|Lubusz|66-200
Środa Wielkopolska|Greater Poland|63-000,63-001,63-002
Kamienna Góra|Lower Silesia|58-400
Łęczna|Lublin|21-010,21-011,21-017
Wieluń|Łódź Voivodeship|98-300
Polkowice|Lower Silesia|59-100,59-101
Rawicz|Greater Poland|63-900
Gryfino|West Pomerania|74-100
Działdowo|Warmia-Masuria|13-200
Gostyń|Greater Poland|63-800
Końskie|Świętokrzyskie|26-200
Ozorków|Łódź Voivodeship|95-035,95-037,95-038
Chełmno|Kujawsko-Pomorskie|86-200,86-202
Aleksandrów Łódzki|Łódź Voivodeship|95-069,95-070
Tomaszów Lubelski|Lublin|22-600,22-602
Strzelce Opolskie|Opole Voivodeship|47-100
Pionki|Mazovia|26-270,26-670,26-675
Chodzież|Greater Poland|64-800
Bieruń|Silesia|41-155,43-144,43-150,43-155
Nakło nad Notecią|Kujawsko-Pomorskie|89-100
Krasnystaw|Lublin|22-300
Kęty|Lesser Poland|31-650,32-650
Wadowice|Lesser Poland|34-100
Pisz|Warmia-Masuria|12-200
Sokółka|Podlasie|16-100
Pułtusk|Mazovia|06-100
Pyskowice|Silesia|44-120
Gostynin|Mazovia|09-500,09-501,09-502
Sierpc|Mazovia|09-200,09-201
Trzebinia|Lesser Poland|32-540,32-541
Wieliczka|Lesser Poland|32-020
Międzyrzecz|Lubusz|66-000,66-030,66-300
Hrubieszów|Lublin|22-500
Szamotuły|Greater Poland|64-500
Łask|Łódź Voivodeship|98-100,98-101
Orzesze|Silesia|43-180
Sulejówek|Mazovia|05-070,05-071
Złotów|Greater Poland|77-400
Braniewo|Warmia-Masuria|14-500
Konstantynów Łódzki|Łódź Voivodeship|95-050
Krapkowice|Opole Voivodeship|47-300,47-303,47-340
Łańcut|Subcarpathia|37-100
Sokołów Podlaski|Mazovia|08-300,08-301
Reda|Pomerania|84-240
Sulechów|Lubusz|66-100
Oborniki|Greater Poland|64-600
Józefów|Mazovia|05-119,05-300,05-410,05-420,05-860
Libiąż|Lesser Poland|32-500,32-590,32-593,32-599
Kostrzyn nad Odrą|Lubusz|66-470
Dęblin|Lublin|08-530
Rawa Mazowiecka|Łódź Voivodeship|96-200
Myślenice|Lesser Poland|32-400
Kobyłka|Mazovia|05-230
Pleszew|Greater Poland|63-300
Słubice|Lubusz|69-100
Zielonka|Mazovia|05-220
Radlin|Silesia|44-310
Radzionków|Silesia|41-922
Międzyrzec Podlaski|Lublin|21-560
Busko-Zdrój|Świętokrzyskie|28-100
Kozienice|Mazovia|26-900
Trzcianka|Greater Poland|64-980
Brzesko|Lesser Poland|32-800
Jędrzejów|Świętokrzyskie|28-300
Boguszów-Gorce|Lower Silesia|58-370
Bytów|Pomerania|77-100
Gryfice|West Pomerania|72-300,72-344
Przasnysz|Mazovia|06-300
Nowogard|West Pomerania|72-200
Gubin|Lubusz|66-620
Rypin|Kujawsko-Pomorskie|87-500
Konstancin-Jeziorna|Mazovia|05-510,05-520
Lidzbark Warmiński|Warmia-Masuria|11-100
Bogatynia|Lower Silesia|59-916,59-920
Łapy|Podlasie|18-100
Namysłów|Opole Voivodeship|46-100
Lędziny|Silesia|41-143,43-140,43-143,43-144
Ustka|Pomerania|76-270
Staszów|Świętokrzyskie|28-200,28-203,28-820
Strzegom|Lower Silesia|58-150
Radzyń Podlaski|Lublin|21-300
Olecko|Warmia-Masuria|19-400
Garwolin|Mazovia|08-400
Przeworsk|Subcarpathia|37-200,37-201
Milanówek|Mazovia|05-822
Choszczno|West Pomerania|73-200
Świdwin|West Pomerania|78-300
Ustroń|Silesia|43-450
Nisko|Subcarpathia|37-400
Złotoryja|Lower Silesia|59-500
Łęczyca|Łódź Voivodeship|99-100
Siemiatycze|Podlasie|17-300
Chełmża|Kujawsko-Pomorskie|87-140
Jelcz Laskowice|Lower Silesia|55-220
Łomianki|Mazovia|05-092
Ropczyce|Subcarpathia|39-100
Nowy Tomyśl|Greater Poland|64-300
Solec Kujawski|Kujawsko-Pomorskie|86-050,86-055,86-060,86-500,89-050
Głuchołazy|Opole Voivodeship|48-340
Głowno|Łódź Voivodeship|95-015
Ząbkowice Śląskie|Lower Silesia|57-200
Kartuzy|Pomerania|83-300
Lubsko|Lubusz|68-300
Władysławowo|Pomerania|84-104,84-120
Grójec|Mazovia|05-600
Nowy Dwór|Lower Silesia|55-100,55-220
Lipno|Kujawsko-Pomorskie|87-600
Kępno|Greater Poland|63-600
Skoczów|Silesia|43-430
Morąg|Warmia-Masuria|14-300,14-301
Limanowa|Lesser Poland|34-600,34-601,34-605
Nidzica|Warmia-Masuria|13-100
Słupca|Greater Poland|62-400
Wschowa|Lubusz|67-400
Ostrzeszów|Greater Poland|63-500
Barlinek|West Pomerania|74-320
Chojnów|Lower Silesia|59-225
Pszów|Silesia|44-300,44-370
Żnin|Kujawsko-Pomorskie|88-400
Szerszenie|Podlasie|17-300
Leżajsk|Subcarpathia|37-300,39-300
Wąbrzeźno|Kujawsko-Pomorskie|87-200
Grodzisk Wielkopolski|Greater Poland|62-065
Dębno|West Pomerania|74-311,74-400
Gołdap|Warmia-Masuria|19-500
Głubczyce|Opole Voivodeship|48-100
Wolsztyn|Greater Poland|64-200
Tuchola|Kujawsko-Pomorskie|89-500,89-504
Sławno|West Pomerania|76-100
Zdzieszowice|Opole Voivodeship|47-330
Człuchów|Pomerania|77-300
Koluszki|Łódź Voivodeship|95-040,95-041,95-042
Złocieniec|West Pomerania|78-520
Darłowo|West Pomerania|76-150
Włodawa|Lublin|22-200
Rabka-Zdrój|Lesser Poland|34-700,34-720
Golub-Dobrzyń|Kujawsko-Pomorskie|87-400
Kłobuck|Silesia|42-100,42-125
Pyrzyce|West Pomerania|74-200
Szprotawa|Lubusz|67-300
Góra|Lower Silesia|56-200
Lubaczów|Subcarpathia|37-600,37-601
Węgrów|Mazovia|07-100
Brzeg Dolny|Lower Silesia|56-120,56-122
Mogilno|Kujawsko-Pomorskie|88-300
Wolin|West Pomerania|72-510
Strzelin|Lower Silesia|57-100
Mosina|Greater Poland|62-050
Brwinów|Mazovia|05-804,05-808,05-840
Aleksandrów Kujawski|Kujawsko-Pomorskie|87-700
Brzeziny|Łódź Voivodeship|95-060
Wołów|Lower Silesia|50-100,56-100
Krynica-Zdrój|Lesser Poland|33-338,33-380,33-381,33-383
Pasłęk|Warmia-Masuria|14-400
Trzebnica|Lower Silesia|50-100,55-100,55-101,55-102
Błonie|Mazovia|05-505,05-870
Krosno Odrzańskie|Lubusz|66-600
Szydłowiec|Mazovia|26-500
Myślibórz|West Pomerania|74-300
Kozy|Silesia|43-340
Węgorzewo|Warmia-Masuria|11-600
Janów Lubelski|Lublin|23-300
Pińczów|Świętokrzyskie|28-400
Miechów|Lesser Poland|32-200,32-201
Nowa Dęba|Subcarpathia|39-460
Wronki|Greater Poland|64-510
Puck|Pomerania|84-100
Wisła|Silesia|43-300,43-460
Milicz|Lower Silesia|56-300
Dąbrowa Tarnowska|Lesser Poland|33-200
Drawsko Pomorskie|West Pomerania|78-500
Warka|Mazovia|05-660
Nowe Miasto Lubawskie|Warmia-Masuria|13-300
Międzychód|Greater Poland|64-400
Koronowo|Kujawsko-Pomorskie|86-010
Miastko|Pomerania|77-200
Brzeszcze|Lesser Poland|32-620
Bukowno|Lesser Poland|32-332,33-332
Kowary|Lower Silesia|58-530
Rogoźno|Greater Poland|64-610
Ciechocinek|Kujawsko-Pomorskie|87-720
Syców|Lower Silesia|56-500
Góra Kalwaria|Mazovia|05-530
Włoszczowa|Świętokrzyskie|29-100
Kolno|Podlasie|18-500
Łobez|West Pomerania|73-150
Mońki|Podlasie|19-100
Drezdenko|Lubusz|66-530
Dobre Miasto|Warmia-Masuria|11-040
Kolbuszowa|Subcarpathia|36-100
Bystrzyca Kłodzka|Lower Silesia|57-500
Biskupiec|Warmia-Masuria|11-300
Trzebiatów|West Pomerania|72-320
Karczew|Mazovia|05-480
Parczew|Lublin|21-200
Olesno|Opole Voivodeship|46-300
Kudowa-Zdrój|Lower Silesia|57-350
Sulęcin|Lesser Poland|69-200
Poniatowa|Lublin|24-320
Skwierzyna|Lubusz|66-440
Murowana Goślina|Greater Poland|62-095
Maków Mazowiecki|Mazovia|06-200
Strzelce Krajeńskie|Lubusz|66-500
Krzeszowice|Lesser Poland|32-064,32-065
Ozimek|Opole Voivodeship|46-040
Pawłowice|Silesia|43-250,43-251
Blachownia|Silesia|42-290
Nadarzyn|Mazovia|05-830
Nowy Dwór Gdański|Pomerania|82-100
Sucha Beskidzka|Lesser Poland|30-200,34-200
Sztum|Pomerania|82-400
Kożuchów|Lubusz|67-120
Lwówek Śląski|Lower Silesia|56-600,59-600
Ryki|Lublin|08-500
Ustrzyki Dolne|Subcarpathia|38-700
Czarna Białostocka|Podlasie|16-020
Kruszwica|Kujawsko-Pomorskie|88-121,88-150,88-153
Wasilków|Podlasie|16-010
Orneta|Warmia-Masuria|11-130
Pieszyce|Lower Silesia|52-500,58-209,58-250,58-500
Czersk|Pomerania|89-650
Niepołomice|Lesser Poland|32-003,32-005
Ziębice|Lower Silesia|57-210,57-220
Lubawa|Warmia-Masuria|14-260
Sępólno Krajeńskie|Kujawsko-Pomorskie|89-400
Szubin|Kujawsko-Pomorskie|89-200
Wysokie Mazowieckie|Podlasie|15-200,18-200
Suchedniów|Świętokrzyskie|26-130
Janikowo|Kujawsko-Pomorskie|88-150,88-160
Wolbrom|Lesser Poland|32-340
Puszczykowo|Greater Poland|62-040,64-060,64-061
Chełmek|Lesser Poland|32-600,32-660,32-661
Kamień Pomorski|West Pomerania|72-400
Żuromin|Mazovia|09-300
Żychlin|Łódź Voivodeship|99-320
Opalenica|Greater Poland|64-330
Kostrzyn|Greater Poland|62-025
Stary Sącz|Lesser Poland|33-340,33-342,33-400
Wojkowice|Silesia|42-580
Środa Śląska|Lower Silesia|55-300
Radzymin|Mazovia|05-250
Opole Lubelskie|Lublin|24-300
Strzyżów|Subcarpathia|38-100
Poręba|Silesia|42-480
Wieruszów|Łódź Voivodeship|98-400
Połczyn-Zdrój|West Pomerania|78-320
Pobiedziska|Greater Poland|62-010
Kalety|Silesia|42-660
Grodków|Opole Voivodeship|49-200
Wola|Silesia|42-225,42-227,43-225,43-227
Mierzyn|West Pomerania|72-003,72-006
Prabuty|Pomerania|82-550
Jastrowie|Greater Poland|64-915,64-916
Oborniki Śląskie|Lower Silesia|51-120,55-120
Zawadzkie|Opole Voivodeship|47-120,47-126
Pelplin|Pomerania|83-130
Ożarów Mazowiecki|Mazovia|05-850
Chocianów|Lower Silesia|59-140
Lidzbark|Warmia-Masuria|13-230
Połaniec|Świętokrzyskie|28-230
Praszka|Opole Voivodeship|46-320,46-321
Paczków|Opole Voivodeship|48-370
Imielin|Silesia|41-407
Zwoleń|Mazovia|26-700
Gorzyce|Subcarpathia|39-432
Zelów|Łódź Voivodeship|97-425
Osiek|Lesser Poland|32-608
Trzemeszno|Greater Poland|62-240
Poddębice|Łódź Voivodeship|99-200
Brzozów|Subcarpathia|36-200
Witkowo|Greater Poland|62-230,88-320
Pniewy|Greater Poland|62-045
Barcin|Kujawsko-Pomorskie|88-190
Olsztynek|Warmia-Masuria|11-015
Mszana Dolna|Lesser Poland|34-730
Tłuszcz|Mazovia|05-240
Nasielsk|Mazovia|05-190
Chojna|West Pomerania|74-500
Białobrzegi|Mazovia|26-800
Barczewo|Warmia-Masuria|11-010
Gniewkowo|Kujawsko-Pomorskie|88-140
Łosice|Mazovia|08-200
Kórnik|Greater Poland|62-035
Zbąszyń|Greater Poland|64-360
Łazy|Silesia|32-048,42-450
Tuszyn|Łódź Voivodeship|95-080
Raszyn|Mazovia|05-090
Sędziszów Małopolski|Subcarpathia|39-120
Sierakowice|Pomerania|83-340
Bolszewo|Pomerania|84-200,84-239
Luzino|Pomerania|84-242
Szklarska Poręba|Lower Silesia|58-580
Polanica-Zdrój|Lower Silesia|57-320
Bełżyce|Lublin|24-200
Skarszewy|Pomerania|83-250
Czaplinek|West Pomerania|78-550
Łodygowice|Silesia|34-325
Sobótka|Lower Silesia|50-050,50-051,55-050,55-051,55-505
Sławków|Silesia|41-260
Głuszyca|Lower Silesia|58-340
Rakszawa|Subcarpathia|37-110,37-111
Gryfów Śląski|Lower Silesia|59-620
Twardogóra|Lower Silesia|56-416
Witnica|Lubusz|66-460,74-503
Opatów|Świętokrzyskie|27-500,27-501
Sędziszów|Świętokrzyskie|28-340
Rudnik nad Sanem|Subcarpathia|37-420
Gniew|Pomerania|83-140
Piława Górna|Lower Silesia|58-240
Pajęczno|Łódź Voivodeship|93-330,98-330
Jaworze|Silesia|43-384
Żarów|Lower Silesia|58-130
Kłodawa|Greater Poland|62-650
Tuchów|Lesser Poland|33-170
Koźmin Wielkopolski|Greater Poland|63-270,63-720
Sianów|West Pomerania|76-004
Jabłonna|Mazovia|05-110
Żmigród|Lower Silesia|55-140
Wilkowice|Silesia|43-325,43-365
Piechowice|Lower Silesia|58-573
Żukowo|Pomerania|83-330
Rzepin|Lubusz|69-110
Przemków|Lower Silesia|59-170
Łochów|Mazovia|07-130
Lubawka|Lower Silesia|58-420
Sułkowice|Lesser Poland|32-440,34-120,34-125
Sulejów|Łódź Voivodeship|97-330
Goczałkowice Zdrój|Silesia|42-230,43-200,43-230
Koniecpol|Silesia|42-230
Niemodlin|Opole Voivodeship|49-100,49-156
Kietrz|Opole Voivodeship|48-130
Krzyż Wielkopolski|Greater Poland|64-761
Ksawerów|Łódź Voivodeship|92-701,95-054
Mszczonów|Mazovia|96-320
Nowa Sarzyna|Subcarpathia|37-310
Działoszyn|Łódź Voivodeship|98-355
Wołczyn|Opole Voivodeship|46-250
Zawoja|Lesser Poland|34-221,34-222
Stronie Śląskie|Lower Silesia|57-550
Przysucha|Mazovia|26-400
Dobczyce|Lesser Poland|32-410
Proszowice|Lesser Poland|32-100
Lądek-Zdrój|Lower Silesia|57-540
Nowe|Kujawsko-Pomorskie|86-170
Buk|Greater Poland|64-320
Korczyna|Subcarpathia|38-420
Sieraków|Greater Poland|64-410
Gogolin|Opole Voivodeship|47-320
Wieleń|Greater Poland|64-730
Dynów|Subcarpathia|36-065
Dąbrowa Białostocka|Podlasie|16-200
Czarne|Pomerania|77-330
Szczawnica|Lesser Poland|34-460
Terespol|Lublin|21-550
Lewin Brzeski|Opole Voivodeship|49-340
Orzysz|Warmia-Masuria|12-250
Grybów|Lesser Poland|33-330
Białe Błota|Kujawsko-Pomorskie|86-005,88-306
Więcbork|Kujawsko-Pomorskie|89-410
Strzelno|Kujawsko-Pomorskie|88-320
Stąporków|Świętokrzyskie|26-220
Klucze|Lesser Poland|32-310
Sejny|Podlasie|16-500
Ścinawa|Lower Silesia|59-330
Plewiska|Greater Poland|62-064
Szczyrk|Silesia|43-370
Brenna|Silesia|43-436,43-438
Karlino|West Pomerania|78-230
Boguchwała|Subcarpathia|36-040
Pieńsk|Lower Silesia|59-930
Piwniczna-Zdrój|Lesser Poland|33-350
Pakość|Kujawsko-Pomorskie|88-170
Radziejów|Kujawsko-Pomorskie|88-200
Głogówek|Opole Voivodeship|48-250
Maków Podhalański|Lesser Poland|34-220
Lipsko|Mazovia|27-300
Lesko|Subcarpathia|38-600
Kazimierza Wielka|Świętokrzyskie|28-500
Chełm Śląski|Silesia|41-403
Jedlicze|Subcarpathia|38-404,38-460,38-480
Stęszew|Greater Poland|62-060
Susz|Warmia-Masuria|14-240
Szczawno-Zdrój|Lower Silesia|58-300,58-310
Czaniec|Silesia|43-354
Śmigiel|Greater Poland|64-030
Dzierzgoń|Pomerania|82-440
Chocznia|Lesser Poland|34-123
Międzyzdroje|West Pomerania|72-500
Kuźnia Raciborska|Silesia|47-420,47-430
Radymno|Subcarpathia|37-550
Głogów Małopolski|Subcarpathia|36-060
Choroszcz|Podlasie|16-070
Czerwonak|Greater Poland|62-004,62-005
Kąty Wrocławskie|Lower Silesia|55-050,55-080
Siewierz|Silesia|42-470
Lesznowola|Mazovia|05-506,05-600
Jeżowe|Subcarpathia|37-430
Bolków|Lower Silesia|59-420
Bychawa|Lublin|23-100
Ornontowice|Silesia|43-178
Gościcino|Pomerania|84-241
Stryszawa|Lesser Poland|32-205,34-205,34-206
Wyrzysk|Greater Poland|89-300
Szczebrzeszyn|Lublin|22-460
Debrzno|Pomerania|77-310
Jaworzyna Śląska|Lower Silesia|58-140
Szczytna|Lower Silesia|57-330
Reszel|Warmia-Masuria|11-440
Małkinia Górna|Mazovia|07-319,07-320
Jordanów|Lesser Poland|34-240,34-250
Oleszyce|Subcarpathia|37-630
Otmuchów|Opole Voivodeship|48-385
Markłowice|Silesia|44-321
Żołynia|Subcarpathia|37-110
Komorniki|Greater Poland|62-052,63-004
Strzałkowo|Greater Poland|62-420
Komorów|Mazovia|05-085,05-806
Zagórz|Subcarpathia|38-516,38-540
Iłża|Mazovia|27-100
Nowogród Bobrzański|Lubusz|66-010
Janowiec Wielkopolski|Kujawsko-Pomorskie|88-430
Mysłakowice|Lower Silesia|58-533
Czempiń|Greater Poland|64-020
Zbąszynek|Lubusz|66-210
Bierutów|Lower Silesia|56-420
Jedlina-Zdrój|Lower Silesia|58-330
Zebrzydowice|Silesia|43-410
Ludwin|Lublin|21-075
Piotrków Kujawski|Kujawsko-Pomorskie|88-230
Muszyna|Lesser Poland|33-370
Wieprz|Lesser Poland|34-108,34-122,34-382`;
export const WOMEN = 'Anna|Katarzyna|Maria|Małgorzata|Ewa|Joanna|Agnieszka|Magdalena|Barbara|Aleksandra|Monika|Elżbieta|Marta|Dorota|Karolina|Beata|Jolanta|Agata|Iwona|Krystyna|Grażyna|Natalia|Teresa|Alicja|Paulina|Hanna|Izabela|Justyna|Urszula|Zofia|Danuta|Bożena|Dominika|Renata|Sylwia|Jadwiga|Halina|Kinga|Weronika|Zuzanna|Marzena|Irena|Patrycja|Aneta|Martyna|Kamila|Klaudia|Olga|Janina|Lidia|Helena|Edyta|Ewelina|Gabriela|Lucyna|Wanda|Maja|Alina|Wiktoria|Mirosława|Daria|Mariola|Izabella|Emilia|Anita|Ilona|Marlena|Magda|Aldona|Wiesława|Sandra|Oliwia|Dagmara|Angelika|Stanisława|Antonina|Sabina|Milena|Bogumiła|Eliza|Karina|Bogusława|Jagoda|Kazimiera|Stefania|Michalina|Violetta|Roksana|Marianna|Kaja|Nina|Kornelia|Julita|Józefa|Tatiana|Liliana|Diana|Bogna|Sara|Malwina|Iga|Tamara|Paula|Laura|Róża|Czesława|Olivia|Ludwika|Elwira|Nikola|Żaneta|Łucja|Lena|Celina|Luiza|Marcelina|Władysława|Matylda|Klara|Brygida|Marzanna|Adriana|Kasia|Sławomira|Honorata|Henryka|Marzenna|Zdzisława|Ada|Ludmiła|Bernadeta|Blanka|Bronisława|Romana|Amelia|Judyta|Sonia|Kalina|Cecylia|Aurelia|Irmina|Bernadetta|Eleonora|Leokadia|Ida|Eugenia|Regina|Pola|Nicole';
export const MEN = 'Piotr|Andrzej|Krzysztof|Tomasz|Marek|Paweł|Wojciech|Michał|Jan|Marcin|Jacek|Maciej|Jerzy|Adam|Grzegorz|Zbigniew|Stanisław|Dariusz|Łukasz|Janusz|Robert|Jarosław|Mariusz|Tadeusz|Jakub|Rafał|Ryszard|Mirosław|Mateusz|Artur|Sławomir|Józef|Leszek|Przemysław|Bartosz|Roman|Waldemar|Aleksander|Henryk|Marian|Wiesław|Kazimierz|Kamil|Sebastian|Antoni|Witold|Arkadiusz|Bogdan|Karol|Radosław|Bartłomiej|Daniel|Włodzimierz|Szymon|Damian|Bogusław|Konrad|Dawid|Cezary|Stefan|Mieczysław|Mikołaj|Władysław|Zdzisław|Adrian|Filip|Dominik|Patryk|Edward|Franciszek|Ireneusz|Kacper|Czesław|Lech|Zygmunt|Wiktor|Eugeniusz|Hubert|Krystian|Igor|Romuald|Zenon|Sylwester|Wacław|Norbert|Błażej|Miłosz|Bronisław|Bernard|Juliusz|Oskar|Maksymilian|Ludwik|Ignacy|Remigiusz|Bolesław|Julian|Bohdan|Jędrzej|Marcel|Gabriel|Joachim|Szczepan|Lesław|Sergiusz|Oliwier|Kuba|Leon|Edmund|Lucjan|Michael|Bogumił|Olaf|Borys|Feliks|Eryk|Kajetan|Emil|Olgierd|Benedykt|Alfred|Thomas|David|Tymoteusz|Ernest|Konstanty|Albert|Wincenty|Peter|Klaudiusz|Alan|Seweryn|Leonard|Rajmund|Ziemowit|Fabian|Iwo|Gerard|Arnold|Florian|Maurycy|Martin|Alojzy|Marceli|Christian|Aleksy|Paul';
export const FAMILY: { all?: string; women?: string; men?: string } = { women: 'Kowalska|Kamińska|Jankowska|Dąbrowska|Wójcik|Nowakowska|Jaworska|Woźniak|Kwiatkowska|Kozłowska|Lewandowska|Piotrowska|Ostrowska|Zielińska|Michalska|Sokołowska|Klimek|Sadowska|Zając|Pawłowska|Kowalczyk|Nowicka|Szymańska|Mazur|Kaczmarek|Grabowska|Jakubowska|Krawczyk|Marciniak|Zawadzka|Majewska|Górska|Gajewska|Jasińska|Wróblewska|Zalewska|Sosnowska|Włodarczyk|Michalak|Czarnecka|Jabłońska|Olszewska|Domańska|Wilk|Bąk|Marek|Kot|Król|Malinowska|Bednarek|Duda|Urban|Baranowska|Adamska|Szewczyk|Witkowska|Rutkowska|Lis|Krajewska|Sowa|Sikora|Adamczyk|Tomaszewska|Mikołajczyk|Walczak|Konieczna|Polak|Krupa|Mazurek|Janicka|Żukowska|Zięba|Sawicka|Piekarska|Stankiewicz|Leszczyńska|Kowalski|Andrzejewska|Kalinowska|Wróbel|Wieczorek|Chmielewska|Szczepańska|Marzec|Marcinkowska|Kowalewska|Bielawska|Kozak|Dudek|Pietrzak|Sobczak|Nowacka|Chmiel|Sikorska|Guzik|Ciesielska|Stępień|Przybylska|Kołodziejczyk|Lisowska|Markiewicz|Żak|Kulesza|Bieńkowska|Sienkiewicz|Zakrzewska|Wasilewska|Mróz|Mazurkiewicz|Laskowska|Górniak|Czerwińska|Drozdowska|Adamowicz|Ziółkowska|Ratajczak|Werner|Kuczyńska|Kasprzak|Kucharska|Brzozowska|Kubiak|Wierzbicka|Łukaszewska|Urbaniak|Małecka|Bukowska|Maliszewska|Cieślak|Żebrowska|Markowska|Sowińska|Matysiak|Piasecka|Jaroszewicz|Milewska|Leśniak|Chojnacka|Augustyniak|Gajda|Baran|Kowalik|Czajka|Królikowska|Sroka|Kruk|Frąckowiak|Skrzypek|Długosz|Rybicka', men: 'Kowalski|Zieliński|Kamiński|Lewandowski|Wójcik|Kozłowski|Szymański|Dąbrowski|Kaczmarek|Mazur|Kowalczyk|Michalski|Piotrowski|Majewski|Pawłowski|Witkowski|Woźniak|Grabowski|Sikora|Kwiatkowski|Klimek|Adamczyk|Rutkowski|Wieczorek|Jabłoński|Górski|Nowakowski|Olszewski|Król|Wróbel|Nowicki|Szewczyk|Krawczyk|Sokołowski|Ostrowski|Tomaszewski|Walczak|Wróblewski|Maciejewski|Adamski|Jaworski|Borkowski|Jasiński|Szczepański|Sobczak|Kubiak|Brzozowski|Chmielewski|Bąk|Baran|Czarnecki|Malinowski|Mróz|Jakubowski|Stępień|Krajewski|Janicki|Cieślak|Zawadzki|Dobrowolski|Włodarczyk|Marciniak|Duda|Wolski|Leszczyński|Wilk|Dudek|Sikorski|Urbański|Makowski|Piątek|Bednarek|Kasprzak|Kowalik|Żukowski|Lis|Borowski|Michalak|Małecki|Baranowski|Kozak|Polak|Kalinowski|Sawicki|Jóźwiak|Andrzejewski|Czerwiński|Gajewski|Górecki|Zając|Kaźmierczak|Nawrocki|Olejniczak|Przybylski|Niemiec|Karpiński|Mazurek|Socha|Stasiak|Chojnacki|Kołodziej|Różański|Lipiński|Krupa|Zych|Dziedzic|Kaleta|Głowacki|Łuczak|Cybulski|Janiszewski|Wierzbicki|Kuczyński|Urbaniak|Wasilewski|Konieczny|Janik|Janowski|Urban|Jastrzębski|Morawski|Sosnowski|Piekarski|Grzybowski|Domański|Lisowski|Markiewicz|Bielecki|Żurek|Leśniak|Wilczyński|Chrzanowski|Mazurkiewicz|Kowalewski|Nowacki|Piasecki|Szczepaniak|Milewski|Sadowski|Wrona|Ratajczak|Moskal|Łukasik|Stefański|Bogucki|Szulc|Kulesza|Musiał|Masłowski|Zięba' };
/** Very well-known people's names these lists can form, as keys (no accents, no
 *  capitals): a roll that lands on one rolls again (Wikidata, CC0; section 16.3). */
export const FAMOUS = 'alfred werner|bronisław malinowski|henryk sienkiewicz|igor sikorski|karol nawrocki|robert lewandowski';
