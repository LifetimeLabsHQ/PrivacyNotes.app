/**
 * CH: towns of 5,000 people or more with their region and postal codes
 * (GeoNames, CC BY 4.0, adapted), and given and family names (Wikidata,
 * CC0). Built by tools/build-persona-countries.mjs; generated, do not edit by
 * hand. Spec: docs/contrib/personas.md (section 16)
 */

/** One town per line: name, region, postal codes (comma-separated), and the
 *  language region where the country has several. */
export const TOWNS = `Zürich|Zurich|8000,8010,8034,8046,8055,8081|de
Basel|Basel-City|4000,4009,4030,4041,4055,4059|de
Lausanne|Vaud|1001,1003,1005,1007,1011,1015|fr
Bern|Bern|3000,3004,3008,3012,3018,3024|de
Winterthur|Zurich|8400,8401,8403,8405,8406,8408|de
Luzern|Lucerne|6000,6002,6004,6006,6007,6014|de
Sankt Gallen|Saint Gallen|9000,9006,9010,9013,9016,9024|de
Lugano|Ticino|6900,6901,6903|it
Biel/Bienne|Bern|2500,2501,2502,2503,2504,2505|de
Thun|Bern|3600,3602,3603,3604,3607,3608|de
Bellinzona|Ticino|6500,6501,6503|it
Köniz|Bern|3098|de
Fribourg|Fribourg|1700,1701,1708|de
La Chaux-de-Fonds|Neuchâtel|2300,2301,2303,2304|fr
Schaffhausen|Schaffhausen|8200,8201,8203,8207,8208|de
Chur|Grisons|7000,7001,7004,7006,7007|de
Uster|Zurich|8610|de
Neuchâtel|Neuchâtel|2000|fr
Emmen|Lucerne|6032|de
Zug|Zug|6300,6301,6302,6303|de
Yverdon-les-Bains|Vaud|1400,1401|fr
Vernier|Geneva|1214|fr
Montreux|Vaud|1820|fr
Frauenfeld|Thurgau|8500,8501,8502,8503,8509,8510|de
Kriens|Lucerne|6010,6011|de
Bulle|Fribourg|1630|de
Horgen|Zurich|8810|de
Kreuzlingen|Thurgau|8280|de
Opfikon|Zurich|8152|de
Aarau|Aargau|5000,5004|de
Dietikon|Zurich|8953|de
Baar|Zug|6340,6341|de
Bülach|Zurich|8180|de
Riehen|Basel-City|4125|de
Vevey|Vaud|1800,1811|fr
Dübendorf|Zurich|8600|de
Meyrin|Geneva|1217|fr
Baden|Aargau|5400,5401,5402,5404,5405,5406|de
Olten|Solothurn|4600,4605,4609|de
Wettingen|Aargau|5430|de
Allschwil|Basel-Landschaft|4123|de
Monthey|Valais|1870|de
Jona|Saint Gallen|8645|de
Onex|Geneva|1213|fr
Muttenz|Basel-Landschaft|4132|de
Nyon|Vaud|1260|fr
Sierre|Valais|3960|de
Solothurn|Solothurn|4500,4501,4502,4503,4509|de
Cham|Zug|6330|de
Burgdorf|Bern|3400,3401|de
Kloten|Zurich|8302|de
Pully|Vaud|1009|fr
Grenchen|Solothurn|2540|de
Einsiedeln|Schwyz|8840|de
Locarno|Ticino|6600,6601,6604,6605|it
Herisau|Appenzell Ausserrhoden|9100,9102|de
Steffisburg|Bern|3612,3613|de
Morges|Vaud|1110|fr
Adliswil|Zurich|8134|de
Schwyz|Schwyz|6430,6431|de
Mendrisio|Ticino|6850|it
Pratteln|Basel-Landschaft|4133|de
Arbon|Thurgau|9320|de
Freienbach|Schwyz|8807|de
Meilen|Zurich|8706|de
Langenthal|Bern|4900,4901|de
Binningen|Basel-Landschaft|4102|de
Thalwil|Zurich|8800|de
Wädenswil|Zurich|8820|de
Thônex|Geneva|1226|fr
Uzwil|Saint Gallen|9240|de
Liestal|Basel-Landschaft|4410|de
Schlieren|Zurich|8952|de
Delémont|Jura|2800|fr
Spiez|Bern|3700|de
Glarus|Glarus|8750|de
Horw|Lucerne|6048|de
Affoltern am Albis|Zurich|8910|de
Spreitenbach|Aargau|8957|de
Wallisellen|Zurich|8304|de
Zofingen|Aargau|4800,4801|de
Münchenstein|Basel-Landschaft|4142|de
Ittigen|Bern|3063|de
Ebikon|Lucerne|6030,6031|de
Versoix|Geneva|1290|fr
Amriswil|Thurgau|8580|de
Hinwil|Zurich|8340|de
Worb|Bern|3076|de
Lyss|Bern|3250|de
Münsingen|Bern|3110|de
Rheinfelden|Aargau|4310|de
Gland|Vaud|1196|fr
Lenzburg|Aargau|5600|de
Plan-les-Ouates|Geneva|1228|fr
Prilly|Vaud|1008|fr
La Tour-de-Peilz|Vaud|1814|fr
Chêne-Bougeries|Geneva|1224|fr
Rotkreuz|Zug|6343|de
Oftringen|Aargau|4665|de
Sarnen|Obwalden|6060|de
Birsfelden|Basel-Landschaft|4127|de
Crans-Montana|Valais|3963|de
Le Locle|Neuchâtel|2400|fr
Richterswil|Zurich|8805|de
Aigle|Vaud|1860|fr
Villars-sur-Glâne|Fribourg|1752|de
Sursee|Lucerne|6210|de
Payerne|Vaud|1530|fr
Arth|Schwyz|6415|de
Münchenbuchsee|Bern|3053|de
Veyrier|Geneva|1255|fr
Le Grand-Saconnex|Geneva|1218|fr
Bernex|Geneva|1233|fr
Flawil|Saint Gallen|9230|de
Therwil|Basel-Landschaft|4106|de
Weinfelden|Thurgau|8570|de
Möhlin|Aargau|4313|de
Suhr|Aargau|5034|de
Belp|Bern|3123|de
Arlesheim|Basel-Landschaft|4144|de
Zuchwil|Solothurn|4528|de
Hombrechtikon|Zurich|8634|de
Urdorf|Zurich|8901,8902|de
Gstaad|Bern|3780|de
Zollikofen|Bern|3052|de
Goldach|Saint Gallen|9403|de
Hünenberg|Zug|6331|de
Rorschach|Saint Gallen|9400,9401|de
Romanshorn|Thurgau|8590|de
Landquart|Grisons|7302|de
Conthey|Valais|1964|de
Lutry|Vaud|1095|fr
Wittenbach|Saint Gallen|9300,9301|de
Steinhausen|Zug|6312|de
Stans|Nidwalden|6370,6371|de
Hochdorf|Lucerne|6280,6281|de
Wattwil|Saint Gallen|9630|de
Chiasso|Ticino|6830|it
Unterägeri|Zug|6314|de
Chêne-Bourg|Geneva|1225|fr
Neuenhof|Aargau|5432|de
Männedorf|Zurich|8708|de
Visp|Valais|3930|de
Biberist|Solothurn|4562|de
Willisau|Lucerne|6130|de
Giubiasco|Ticino|6512|it
Schübelbach|Schwyz|8862|de
Moutier|Jura|2740|fr
Epalinges|Vaud|1066|fr
Marly|Fribourg|1723|de
Aadorf|Thurgau|8355|de
Oberentfelden|Aargau|5036|de
Naters|Valais|3904|de
Regensdorf|Zurich|8105|de
Rothrist|Aargau|4852|de
Bussigny|Vaud|1030|fr
Düdingen|Fribourg|3186|de
Siebnen|Schwyz|8854|de
Embrach|Zurich|8424|de
Bassersdorf|Zurich|8303|de
Langnau am Albis|Zurich|8135|de
Wollerau|Schwyz|8832|de
Igis|Grisons|7206|de
Aarburg|Aargau|4663|de
Nidau|Bern|2560|de
Windisch|Aargau|5210|de
Porrentruy|Jura|2900|fr
Frutigen|Bern|3714|de
Minusio|Ticino|6648|it
Zermatt|Valais|3920|de
Saanen|Bern|3792|de
Cologny|Geneva|1223|fr
Crissier|Vaud|1023|fr
Gränichen|Aargau|5722|de
Meggen|Lucerne|6045|de
Sirnach|Thurgau|8370|de
Dornach|Solothurn|4143|de
Thal|Saint Gallen|9425|de
Ruswil|Lucerne|6017|de
Grabs|Saint Gallen|9472|de
Untersiggenthal|Aargau|5417|de
Trimbach|Solothurn|4632|de
Malters|Lucerne|6102|de
Frenkendorf|Basel-Landschaft|4402|de
Sargans|Saint Gallen|7320|de
Derendingen|Solothurn|4552|de
Bolligen|Bern|3065|de
Losone|Ticino|6616|it
Neuenkirch|Lucerne|6206|de
Bex|Vaud|1880|fr
Collombey|Valais|1868|de
Fully|Valais|1926|de
Bottmingen|Basel-Landschaft|4103|de
Biasca|Ticino|6710|it
Sissach|Basel-Landschaft|4450|de
Balsthal|Solothurn|4710|de
Zollikon|Zurich|8702|de
Oberengstringen|Zurich|8102|de
Massagno|Ticino|6900|it
Echallens|Vaud|1040|fr
Stäfa|Zurich|8712|de
Les Avanchets|Geneva|1220|fr
Peseux|Neuchâtel|2034|fr
Gelterkinden|Basel-Landschaft|4460|de
Uetendorf|Bern|3661|de
Appenzell|Appenzell Innerrhoden|9050|de
Laufen|Basel-Landschaft|4242|de
Oberuzwil|Saint Gallen|9242|de
Adligenswil|Lucerne|6043|de
Savièse|Valais|1965|de
Uznach|Saint Gallen|8730|de
Buochs|Nidwalden|6374|de
Herzogenbuchsee|Bern|3360|de
Heimberg|Bern|3627|de
Würenlos|Aargau|5436|de
Villmergen|Aargau|5612|de
Menziken|Aargau|5737|de
Basse-Nendaz|Valais|1996|de
Diepoldsau|Saint Gallen|9444|de
Buchrain|Lucerne|6033|de
Goldau|Schwyz|6410|de
Altendorf|Schwyz|8852|de
Le Mont-sur-Lausanne|Vaud|1052|fr
Blonay|Vaud|1807|fr
Küttigen|Aargau|5024|de
Saint-Imier|Bern|2610|de
Kerns|Obwalden|6064|de
Sumiswald|Bern|3454|de
Unterseen|Bern|3800|de
Rümlang|Zurich|8153|de
Orbe|Vaud|1350|fr
Châtel-Saint-Denis|Fribourg|1618|de
Ascona|Ticino|6612|it
Interlaken|Bern|3800|de
Bad Ragaz|Saint Gallen|7310|de
Estavayer-le-Lac|Fribourg|1470|de
Greifensee|Zurich|8606|de
Herrliberg|Zurich|8704|de`;
export const WOMEN = 'Barbara|Nicole|Sandra|Anna|Sarah|Fabienne|Karin|Laura|Claudia|Martina|Christine|Monika|Isabelle|Ursula|Andrea|Caroline|Franziska|Daniela|Brigitte|Eva|Corinne|Nina|Anne|Manuela|Esther|Sabrina|Sabine|Silvia|Céline|Ruth|Susanne|Nadine|Nathalie|Lea|Sophie|Stefanie|Regula|Maria|Patricia|Tanja|Simone|Michelle|Melanie|Marie|Alexandra|Aline|Sonja|Marianne|Elisabeth|Christina|Bettina|Lara|Rahel|Judith|Sara|Anja|Jessica|Chiara|Michèle|Jasmin|Chantal|Yvonne|Nadja|Kathrin|Anita|Marina|Angela|Katrin|Livia|Katharina|Doris|Mirjam|Stephanie|Katja|Carmen|Sibylle|Denise|Cornelia|Elena|Catherine|Jacqueline|Nora|Isabel|Julie|Jennifer|Maya|Vanessa|Gabriela|Rita|Selina|Petra|Seraina|Lena|Beatrice|Vera|Monica|Valérie|Sina|Verena|Sylvie|Laurence|Noemi|Annina|Maja|Larissa|Janine|Ramona|Heidi|Ariane|Florence|Pascale|Camille|Françoise|Tamara|Irene|Rebecca|Eliane|Annette|Corina|Madeleine|Carole|Olivia|Salome|Nadia|Charlotte|Fanny|Claire|Sabina|Linda|Marion|Flavia|Muriel|Regina|Iris|Lucie|Rachel|Deborah|Miriam|Audrey|Johanna|Tina|Pauline|Myriam|Fiona|Elisa|Jana|Bianca|Natalie';
export const MEN = 'Thomas|Daniel|Peter|Christian|Andreas|Martin|Michael|Markus|Stefan|Urs|Christoph|Patrick|David|Marc|Simon|Beat|Philippe|Pascal|Roland|Nicolas|Marcel|Matthias|Bruno|Jürg|Lukas|Reto|Hans|Alain|Michel|Stephan|Olivier|Pierre|Philipp|Roger|Adrian|Walter|André|René|Rolf|Felix|Paul|Oliver|Luca|Manuel|Alexander|Jan|Florian|Fabian|Roman|Mario|Laurent|Samuel|Yves|Claudio|Jonas|Tobias|Sandro|Christophe|Bernhard|François|Dominik|Stéphane|Werner|Benjamin|Heinz|Robert|Fabio|Frédéric|Alex|Jacques|Kevin|Kurt|Ueli|Alexandre|Jean|Thierry|Dominique|Rudolf|Vincent|Tim|Remo|Franz|Cédric|Max|Raphael|Bernard|Joël|Gabriel|Julien|Ulrich|Antoine|Alfred|Mathias|Denis|Sébastien|Erich|Valentin|Nico|Ruedi|Josef|Lucas|Yannick|Sven|Dieter|Didier|Richard|Lars|Ralph|Guido|Jean-Pierre|Johannes|Mark|Ivan|Robin|Fritz|Karl|Gilles|Lorenz|Hanspeter|Silvan|Carlo|Serge|Nicola|Chris|Andy|Julian|Kaspar|Ernst|Jörg|Noah|Roberto|Dominic|Dario|Gregor|Mike|Mauro|Matteo|Jonathan|Paolo|Ivo|Nils|Sebastian|Lorenzo|Georg|Patrik|Erwin';
export const FAMILY: { all?: string; women?: string; men?: string } = { all: 'Müller|Schmid|Keller|Meier|Weber|Huber|Schneider|Fischer|Moser|Baumann|Meyer|Brunner|Graf|Frei|Frey|Widmer|Marti|Bachmann|Berger|Suter|Steiner|Gerber|Bucher|Baumgartner|Zimmermann|Roth|Wyss|Kaufmann|Lüthi|Egli|Studer|Bühler|Koch|Lehmann|Sutter|Kunz|Hug|Fuchs|Gasser|Hofer|Michel|Hess|Peter|Christen|Ammann|Favre|Koller|Hunziker|Zürcher|Stocker|Egger|Furrer|Sommer|Hofmann|Schnyder|Schwarz|Flückiger|Martin|Zehnder|Leuenberger|Maurer|Hartmann|Pfister|Vogel|Küng|Schweizer|Siegenthaler|Betschart|Wehrli|Scherrer|Eichenberger|Hauser|Haas|Hürlimann|Ackermann|Schär|Rüegg|Hasler|Imhof|Schmidt|Rochat|Ziegler|Stalder|Rohner|Lüscher|Vogt|Senn|Steiger|Herzog|Bernasconi|Seiler|Giger|Haller|Fässler|Mäder|Lang|Schlegel|Mettler|Bühlmann|Baur|Friedli|Landolt|Matter|Wenger|Portmann|Zaugg|Schuler|Staub|Gisler|Lutz|Steinmann|Kälin|Bieri|Wolf|Kaiser|Kohler|Steffen|Merz|Reichmuth|Arnold|Bosshard|Kessler|Stadelmann|Marty|Wettstein|Herrmann|Schwab|Albrecht|Fehr|Stadler|Villiger|Reinhard|Alder|Graber|Zumstein|Jost|Rossi|Schläpfer|Wittwer|Zeller|Geiser|Bärtschi|Gross|Meister|Käser|Ott|Locher|Stettler|Kistler|Sieber' };
/** Very well-known people's names these lists can form, as keys (no accents, no
 *  capitals): a roll that lands on one rolls again (Wikidata, CC0; section 16.3). */
export const FAMOUS = 'alex muller|chris martin|christina koch|david gross|ernst fischer|felix baumgartner|frederic schlegel|fritz lang|hans fischer|heinz fischer|karl ziegler|kurt alder|max muller|max weber|paolo rossi|paul martin|robert fischer|robert koch|roman herzog|rudolf hess|rudolf steiner|thomas muller|tim roth|werner herzog';
