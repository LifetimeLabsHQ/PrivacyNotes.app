/**
 * SE: towns of 5,000 people or more with their region and postal codes
 * (GeoNames, CC BY 4.0, adapted), and given and family names (Wikidata,
 * CC0). Built by tools/build-persona-countries.mjs; generated, do not edit by
 * hand. Spec: docs/contrib/personas.md (section 16)
 */

/** One town per line: name, region, postal codes (comma-separated), and the
 *  language region where the country has several. */
export const TOWNS = `Stockholm|Stockholm|100 04,104 51,109 61,112 29,114 73,118 20
Malmö|Skåne|200 01,205 40,208 41,209 44,211 55,214 36
Uppsala|Uppsala|741 51,751 30,752 27,753 15,754 31,756 50
Linköping|Östergötland|580 02,581 81,582 22,582 74,585 97,587 52
Örebro|Örebro|700 02,701 35,701 95,702 29,703 40,703 70
Sollentuna|Stockholm|191 00,191 33,191 47,191 86,192 32,192 68
Umeå|Västerbotten|900 01,901 78,903 34,904 26,906 25,907 33
Västerås|Västmanland|720 01,721 23,721 70,722 20,723 44,724 70
Jönköping|Jönköping|550 01,551 17,551 92,553 21,554 48,555 93
Helsingborg|Skåne|250 02,252 08,252 84,254 52,258 04,258 95
Norrköping|Östergötland|600 00,601 17,602 05,602 35,603 56,603 87
Huddinge|Stockholm|141 00,141 21,141 33,141 43,141 54,141 68
Lund|Skåne|220 02,222 21,223 49,224 60,226 00,227 21
Luleå|Norrbotten|971 00,971 75,972 34,973 29,974 36,975 97
Haninge|Stockholm|136 00,136 22,136 43,136 52,136 64,136 73
Gävle|Gävleborg|800 02,801 33,802 50,802 80,804 23,806 31
Borås|Västra Götaland|501 00,503 30,504 50,506 41,508 15,508 58
Växjö|Kronoberg|350 02,351 12,351 86,352 33,352 50,352 70
Södertälje|Stockholm|151 00,151 23,151 46,151 64,151 92,152 44
Halmstad|Halland|300 04,301 19,302 20,302 38,302 56,302 74
Eskilstuna|Södermanland|630 03,631 80,632 23,633 40,633 57,635 11
Solna|Stockholm|105 04,169 55,169 93,170 80,171 29,171 69
Karlskrona|Blekinge|371 00,371 14,371 30,371 41,371 52,371 82
Karlstad|Värmland|650 01,651 13,652 13,652 37,654 58,656 33
Mölndal|Västra Götaland|431 00,431 23,431 35,431 44,431 59,431 69
Täby|Stockholm|183 00,183 26,183 56,183 78,187 29,187 52
Sundsvall|Västernorrland|850 02,851 83,853 58,857 41,859 27,859 65
Östersund|Jämtland|831 00,831 30,831 55,831 83,839 12,839 36
Trollhättan|Västra Götaland|461 00,461 24,461 37,461 52,461 64,461 82
Lidingö|Stockholm|181 00,181 22,181 35,181 46,181 61,181 75
Borlänge|Dalarna|781 00,781 26,781 84,781 98,784 42,784 62
Tumba|Stockholm|147 00,147 23,147 33,147 41,147 46,147 54
Kristianstad|Skåne|290 30,291 08,291 29,291 41,291 53,291 80
Nyköping|Södermanland|611 00,611 20,611 32,611 46,611 64,611 84
Kalmar|Kalmar|390 02,391 27,392 34,392 48,393 54,394 74
Falun|Dalarna|791 01,791 18,791 30,791 44,791 62,791 83
Skövde|Västra Götaland|541 01,541 28,541 43,541 63,541 94,549 54
Upplands Väsby|Stockholm|194 00,194 26,194 38,194 53,194 67,194 79
Skellefteå|Västerbotten|931 00,931 30,931 40,931 52,931 64,931 87
Uddevalla|Västra Götaland|451 01,451 19,451 31,451 51,451 71,451 84
Sundbyberg|Stockholm|172 00,172 29,172 63,172 78,174 27,174 55
Varberg|Halland|432 00,432 17,432 31,432 40,432 50,432 81
Åkersberga|Stockholm|184 00,184 25,184 33,184 40,184 60,184 85
Örnsköldsvik|Västernorrland|891 01,891 22,891 30,891 38,891 50,891 80
Danderyd|Stockholm|182 00,182 11,182 17,182 33,182 38,182 56
Landskrona|Skåne|261 00,261 24,261 32,261 39,261 46,261 65
Vallentuna|Stockholm|186 00,186 25,186 35,186 43,186 50,186 60
Motala|Östergötland|581 50,591 23,591 34,591 50,591 70,591 91
Trelleborg|Skåne|231 02,231 24,231 36,231 53,231 64,231 85
Partille|Västra Götaland|433 00,433 24,433 32,433 37,433 44,433 49
Karlskoga|Örebro|691 01,691 24,691 35,691 45,691 54,691 82
Märsta|Stockholm|195 00,195 20,195 32,195 43,195 53,195 81
Lerum|Västra Götaland|443 00,443 22,443 30,443 33,443 38,443 51
Alingsås|Västra Götaland|441 00,441 23,441 32,441 41,441 56,441 83
Nacka|Stockholm|131 00,131 21,131 34,131 43,131 54,131 72
Härnösand|Västernorrland|871 01,871 24,871 32,871 50,871 62,871 85
Sandviken|Gävleborg|811 00,811 22,811 32,811 39,811 53,811 85
Kungälv|Västra Götaland|442 00,442 15,442 31,442 37,442 43,442 80
Falkenberg|Halland|311 00,311 30,311 38,311 46,311 74,311 82
Visby|Gotland|621 00,621 23,621 45,621 58,621 79,621 92
Katrineholm|Södermanland|641 01,641 23,641 33,641 45,641 51,641 91
Ängelholm|Skåne|262 00,262 30,262 42,262 57,262 67,262 81
Vänersborg|Västra Götaland|462 00,462 21,462 31,462 38,462 53,462 80
Trångsund|Stockholm|142 02,142 29,142 61,142 63,142 64,142 66
Piteå|Norrbotten|941 01,941 23,941 34,941 42,941 53,941 85
Lidköping|Västra Götaland|531 01,531 29,531 37,531 50,531 58,531 86
Enköping|Uppsala|745 00,745 28,745 40,745 69,745 92,749 41
Huskvarna|Jönköping|561 01,561 22,561 32,561 39,561 46,561 83
Västervik|Kalmar|593 00,593 24,593 35,593 42,593 61,593 85
Gustavsberg|Stockholm|134 00,134 23,134 29,134 34,134 40,134 50
Karlshamn|Blekinge|374 00,374 22,374 31,374 35,374 39,374 81
Limhamn|Skåne|200 60,216 09,216 14,216 22,216 41,216 46
Norrtälje|Stockholm|761 00,761 24,761 40,761 51,761 64,761 80
Hässleholm|Skåne|281 00,281 21,281 31,281 38,281 47,281 55
Värnamo|Jönköping|331 01,331 25,331 33,331 43,331 55,331 91
Ystad|Skåne|271 00,271 24,271 37,271 45,271 56,271 92
Kungsbacka|Halland|434 00,434 24,434 36,434 43,434 50,434 88
Eslöv|Skåne|241 10,241 23,241 30,241 34,241 38,241 81
Kristinehamn|Värmland|681 01,681 23,681 31,681 38,681 53,681 84
Köping|Västmanland|731 01,731 23,731 31,731 40,731 53,731 92
Oskarshamn|Kalmar|572 00,572 22,572 29,572 35,572 51,572 61
Nässjö|Jönköping|571 00,571 22,571 32,571 38,571 43,571 88
Mölnlycke|Västra Götaland|435 00,435 22,435 31,435 37,435 42,435 83
Falköping|Västra Götaland|521 01,521 23,521 33,521 39,521 45,521 86
Kiruna|Norrbotten|981 01,981 19,981 29,981 37,981 44,981 85
Boden|Norrbotten|961 00,961 22,961 36,961 45,961 62,961 77
Kumla|Örebro|692 01,692 24,692 32,692 37,692 75,692 84
Mariestad|Västra Götaland|542 01,542 24,542 35,542 41,542 47,542 86
Hudiksvall|Gävleborg|824 00,824 14,824 26,824 35,824 45,824 80
Tullinge|Stockholm|146 00,146 22,146 33,146 38,146 46,146 52
Västra Frölunda|Västra Götaland|421 00,421 32,421 45,421 60,421 74,426 58
Ljungby|Kronoberg|341 01,341 10,341 22,341 33,341 41,341 82
Staffanstorp|Skåne|245 01,245 22,245 31,245 35,245 43,245 61
Ludvika|Dalarna|771 01,771 24,771 32,771 41,771 53,771 81
Kinna|Västra Götaland|511 00,511 21,511 24,511 54,511 56,511 59
Höllviken|Skåne|236 01,236 22,236 25,236 34,236 37,236 42
Billdal|Västra Götaland|427 00,427 21,427 24,427 36,427 39,427 42
Höganäs|Skåne|263 00,263 22,263 32,263 36,263 50,263 82
Tranås|Jönköping|573 00,573 24,573 32,573 38,573 43,573 94
Nynäshamn|Stockholm|149 00,149 22,149 31,149 40,149 45,149 81
Arvika|Värmland|671 01,671 23,671 29,671 34,671 50,671 81
Bollnäs|Gävleborg|821 00,821 20,821 26,821 34,821 43,821 82
Strängnäs|Södermanland|645 00,645 22,645 32,645 43,645 52,645 84
Skoghall|Värmland|663 01,663 20,663 22,663 30,663 31,663 33
Vetlanda|Jönköping|574 00,574 23,574 34,574 39,574 43,574 92
Bålsta|Uppsala|746 01,746 24,746 30,746 35,746 40,746 80
Stenungsund|Västra Götaland|444 00,444 23,444 31,444 44,444 52,444 83
Sala|Västmanland|733 01,733 23,733 30,733 34,733 39,733 93
Bunkeflostrand|Skåne|218 00,218 31,218 34,218 38,218 40,218 46
Nybro|Kalmar|382 01,382 24,382 33,382 38,382 43,382 91
Mjölby|Östergötland|595 01,595 24,595 34,595 43,595 54,595 91
Finspång|Östergötland|612 01,612 23,612 33,612 40,612 46,612 91
Oxie|Skåne|238 01,238 22,238 31,238 34,238 37,238 40
Ronneby|Blekinge|372 00,372 20,372 30,372 34,372 39,372 80
Mora|Dalarna|792 01,792 20,792 25,792 33,792 50,792 85
Lomma|Skåne|234 01,234 22,234 31,234 35,234 38,234 41
Onsala|Halland|439 00,439 22,439 25,439 32,439 35,439 91
Söderhamn|Gävleborg|826 01,826 24,826 31,826 37,826 70,826 84
Höör|Skåne|243 01,243 22,243 31,243 34,243 40,243 93
Avesta|Dalarna|774 01,774 22,774 30,774 35,774 61,774 82
Fagersta|Västmanland|737 00,737 22,737 30,737 41,737 46,737 81
Svedala|Skåne|233 01,233 23,233 32,233 37,233 42,233 81
Handen|Stockholm|136 35,136 36,136 37,136 38
Ekerö|Stockholm|178 00,178 22,178 31,178 35,178 39,178 52
Skara|Västra Götaland|532 01,532 23,532 32,532 36,532 41,532 88
Oxelösund|Södermanland|613 00,613 20,613 24,613 32,613 37,613 41
Lindome|Västra Götaland|437 00,437 22,437 32,437 35,437 40,437 91
Arboga|Västmanland|732 01,732 23,732 30,732 45,732 50,732 94
Hallstahammar|Västmanland|734 01,734 22,734 26,734 32,734 36,734 40
Jordbro|Stockholm|137 61,137 62,137 63,137 65,137 66,137 67
Ulricehamn|Västra Götaland|523 01,523 23,523 31,523 36,523 41,523 85
Bjuv|Skåne|267 01,267 22,267 31,267 34,267 37,267 40
Timrå|Västernorrland|861 01,861 22,861 26,861 33,861 36,861 83
Gällivare|Norrbotten|982 01,982 05,982 28,982 35,982 39,982 91
Kista|Stockholm|164 00,164 25,164 35,164 44,164 71,164 81
Gislaved|Jönköping|332 01,332 22,332 28,332 32,332 36,332 80
Eksjö|Jönköping|575 01,575 22,575 32,575 36,575 80,575 93
Kungsängen|Stockholm|196 00,196 21,196 30,196 34,196 39,196 81
Torslanda|Västra Götaland|423 00,423 32,423 37,423 43,423 49,423 54
Vårby|Stockholm|143 00,143 03,143 31,143 40,143 42,143 45
Bjärred|Skåne|237 01,237 21,237 24,237 32,237 35,237 41
Åhus|Skåne|296 00,296 22,296 31,296 34,296 39,296 81
Lindesberg|Örebro|711 01,711 21,711 24,711 33,711 36,711 82
Älmhult|Kronoberg|343 01,343 22,343 31,343 35,343 81,343 93
Saltsjöbaden|Stockholm|133 00,133 21,133 32,133 36,133 41,133 48
Åmål|Västra Götaland|662 00,662 21,662 24,662 31,662 34,662 37
Kävlinge|Skåne|244 00,244 21,244 30,244 36,244 41,244 80
Älta|Stockholm|138 00,138 21,138 30,138 33,138 35,138 37
Åstorp|Skåne|265 01,265 22,265 31,265 34,265 38,265 80
Säffle|Värmland|661 00,661 22,661 26,661 32,661 42,661 91
Arlöv|Skåne|232 01,232 22,232 31,232 34,232 37,232 41
Sigtuna|Stockholm|193 00,193 22,193 28,193 32,193 35,193 40
Sölvesborg|Blekinge|294 00,294 21,294 32,294 38,294 74,294 81
Torshälla|Södermanland|644 01,644 21,644 30,644 32,644 34,644 36
Djursholm|Stockholm|182 05,182 54,182 60,182 63,182 65,182 67
Landvetter|Västra Götaland|438 11,438 14,438 22,438 33,438 36,438 80
Kvissleby|Västernorrland|862 01,862 21,862 23,862 31,862 33,862 91
Alvesta|Kronoberg|342 00,342 11,342 23,342 32,342 36,342 91
Lycksele|Västerbotten|921 01,921 23,921 31,921 36,921 45,921 91
Bankeryd|Jönköping|564 20,564 22,564 24,564 31,564 33,564 35
Klippan|Skåne|264 01,264 22,264 32,264 36,264 39,264 91
Tibro|Västra Götaland|543 01,543 22,543 32,543 35,543 51,543 91
Bro|Stockholm|197 00,197 21,197 30,197 33,197 35,197 91
Tidaholm|Västra Götaland|522 01,522 23,522 30,522 34,522 81,522 85
Hallsberg|Örebro|694 00,694 20,694 24,694 33,694 36,694 82
Skurup|Skåne|274 01,274 21,274 30,274 33,274 37,274 91
Vimmerby|Kalmar|598 01,598 23,598 34,598 39,598 83,598 92
Knivsta|Uppsala|741 01,741 24,741 40,741 45,741 73,741 92
Sjöbo|Skåne|275 00,275 22,275 32,275 35,275 39,275 92
Bromölla|Skåne|295 00,295 21,295 31,295 34,295 37,295 39
Habo|Jönköping|566 00,566 20,566 23,566 31,566 34,566 37
Lysekil|Västra Götaland|453 00,453 21,453 29,453 33,453 38,453 80
Kil|Värmland|665 01,665 21,665 24,665 31,665 33,665 91
Osby|Skåne|283 00,283 21,283 32,283 35,283 43,283 50
Olofström|Blekinge|293 00,293 22,293 32,293 35,293 39,293 42
Kalix|Norrbotten|952 00,952 22,952 32,952 41,952 62,952 91
Hörby|Skåne|242 01,242 22,242 31,242 35,242 92,242 95
Söderköping|Östergötland|614 01,614 22,614 32,614 80,614 90,614 94
Sollefteå|Västernorrland|881 01,881 23,881 30,881 35,881 52,881 85
Hedemora|Dalarna|776 01,776 21,776 28,776 32,776 35,776 91
Nykvarn|Stockholm|155 00,155 21,155 31,155 34,155 80,155 92
Ljusdal|Gävleborg|827 00,827 21,827 25,827 32,827 80,827 91
Degerfors|Örebro|693 01,693 21,693 30,693 32,693 35,693 81
Strömstad|Västra Götaland|452 01,452 24,452 35,452 50,452 83,452 92
Valbo|Gävleborg|818 01,818 20,818 30,818 32,818 34,818 91
Åtvidaberg|Östergötland|597 00,597 23,597 31,597 43,597 53,597 93
Åby|Östergötland|616 00,616 21,616 30,616 32,616 34,616 90
Tomelilla|Skåne|273 01,273 21,273 31,273 35,273 91,273 94
Kållered|Västra Götaland|428 20,428 22,428 31,428 33,428 35,428 37
Simrishamn|Skåne|272 00,272 22,272 31,272 35,272 39,272 91
Ljungsbro|Östergötland|585 07,585 72,585 74,590 69,590 71,590 73
Haparanda|Norrbotten|953 01,953 21,953 24,953 32,953 35,953 85
Nora|Örebro|713 01,713 21,713 30,713 33,713 80,713 91
Flen|Södermanland|642 01,642 22,642 31,642 35,642 82,642 92
Kramfors|Västernorrland|872 00,872 22,872 25,872 31,872 34,872 43
Laholm|Halland|312 00,312 22,312 32,312 35,312 91,312 94
Vellinge|Skåne|235 01,235 25,235 34,235 38,235 43,235 91
Löddeköpinge|Skåne|246 01,246 21,246 30,246 34,246 41,246 50
Forshaga|Värmland|667 01,667 20,667 22,667 30,667 32,667 34
Storvreta|Uppsala|743 01,743 21,743 30,743 34,743 40,743 45
Södra Sandby|Skåne|247 01,247 21,247 25,247 33,247 36,247 82
Dalby|Skåne|240 10,247 00,247 50,247 52,247 54,247 56
Skutskär|Uppsala|814 00,814 20,814 23,814 31,814 40,814 81
Surahammar|Västmanland|735 01,735 21,735 23,735 33,735 35,735 37
Hjo|Västra Götaland|544 01,544 21,544 31,544 34,544 50,544 92
Filipstad|Värmland|682 01,682 21,682 24,682 31,682 33,682 82
Leksand|Dalarna|793 01,793 22,793 25,793 31,793 35,793 80
Hofors|Gävleborg|813 01,813 21,813 27,813 32,813 34,813 81
Åsa|Halland|430 31,439 05,439 51,439 52,439 53,439 54
Järna|Stockholm|153 00,153 21,153 30,153 32,153 37,153 81
Gråbo|Västra Götaland|443 04,443 12,443 15,443 41,443 44,443 71
Malmberget|Norrbotten|983 20,983 21,983 25,983 32,983 34,983 36
Surte|Västra Götaland|445 02,445 52,445 55,445 56,445 57
Holmsund|Västerbotten|913 01,913 20,913 22,913 31,913 33,913 34
Åkarp|Skåne|232 02,232 51,232 52,232 53,232 54
Rydebäck|Skåne|257 21,257 30,257 31,257 32,257 33,257 34
Kungsör|Västmanland|736 01,736 21,736 25,736 32,736 35,736 91
Perstorp|Skåne|284 01,284 21,284 32,284 35,284 37,284 85
Trosa|Södermanland|619 01,619 21,619 30,619 32,619 35,619 80
Tierp|Uppsala|815 00,815 23,815 27,815 38,815 45,815 91
Gnesta|Södermanland|646 01,646 21,646 30,646 32,646 35,646 91
Vadstena|Östergötland|592 01,592 22,592 29,592 32,592 42,592 82
Färjestaden|Kalmar|386 01,386 21,386 30,386 33,386 90,386 94
Viken|Skåne|263 03,263 61,263 62,263 63,263 64,263 65
Mullsjö|Jönköping|565 01,565 20,565 23,565 28,565 32,565 91
Hultsfred|Kalmar|577 01,577 22,577 26,577 33,577 36,577 90
Fristad|Västra Götaland|513 00,513 21,513 34,513 80,513 91,513 93
Vårgårda|Västra Götaland|447 00,447 22,447 31,447 35,447 82,447 92
Sävsjö|Jönköping|576 01,576 21,576 24,576 31,576 35,576 80
Orsa|Dalarna|794 01,794 21,794 30,794 33,794 90,794 92
Hönö|Västra Götaland|475 25,475 40,475 41,475 42
Smedjebacken|Dalarna|777 01,777 22,777 30,777 33,777 51,777 82
Ödåkra|Skåne|254 03,254 04,254 72,254 73,254 75,260 35
Örkelljunga|Skåne|286 01,286 21,286 32,286 35,286 37,286 85
Rättvik|Dalarna|795 01,795 20,795 23,795 32,795 35,795 90
Båstad|Skåne|269 01,269 25,269 35,269 40,269 81,269 92
Vaggeryd|Jönköping|567 01,567 21,567 23,567 30,567 32,567 91
Anderstorp|Jönköping|334 01,334 21,334 23,334 25,334 32,334 35
Grums|Värmland|664 01,664 21,664 23,664 30,664 32,664 34
Götene|Västra Götaland|533 01,533 22,533 30,533 33,533 80,533 95
Sunne|Värmland|686 01,686 22,686 25,686 29,686 33,686 80`;
export const WOMEN = 'Anna|Maria|Karin|Eva|Sara|Lena|Emma|Helena|Hanna|Sofia|Johanna|Malin|Elisabeth|Åsa|Marie|Cecilia|Kristina|Elin|Annika|Linda|Jenny|Margareta|Christina|Katarina|Frida|Ida|Gunilla|Ulrika|Susanne|Birgitta|Amanda|Kerstin|Caroline|Lina|Camilla|Louise|Charlotte|Ingrid|Jessica|Nina|Ann|Matilda|Carina|Maja|Agneta|Elisabet|Linnea|Alexandra|Therese|Lotta|Moa|Kajsa|Stina|Mia|Pia|Marianne|Monica|Lovisa|Ebba|Ylva|Emelie|Karolina|Sofie|Pernilla|Josefin|Erika|Ellen|Sandra|Susanna|Anette|Ulla|Fanny|Petra|Magdalena|Helene|Agnes|Rebecka|Rebecca|Sanna|Klara|Alice|Tove|Charlotta|Emilia|Elsa|Jennie|Clara|Victoria|Tina|Linn|Olivia|Madeleine|Inger|Kristin|Martina|Isabelle|Ingela|Yvonne|Anna-Karin|Felicia|Carolina|Anneli|Gabriella|Nathalie|Astrid|Anne|Josefine|Ella|Carin|Jennifer|Helen|Angelica|Jeanette|Marika|Viktoria|Jonna|Barbro|Wilma|Catharina|Mikaela|Mona|Isabella|Christine|Catarina|Veronica|Ewa|Sarah|Filippa|Erica|Margaretha|Annelie|Monika|Anita|Marina|Mathilda|Gunnel|Britta|Michaela|Sophie|Ellinor|Annica|Evelina|Beatrice|Irene|Mari|Elina|Annie|Paula|Isabel';
export const MEN = 'Johan|Anders|Peter|Lars|Per|Erik|Fredrik|Magnus|Mikael|Daniel|Martin|Jonas|Stefan|Henrik|Mats|Thomas|Andreas|Jan|Hans|Mattias|David|Björn|Patrik|Alexander|Ulf|Marcus|Håkan|Joakim|Robert|Niklas|Karl|Christian|Jesper|Tomas|Göran|Olof|Simon|Nils|Michael|Emil|Bengt|Tobias|Bo|Anton|Gunnar|Gustav|Ola|Sebastian|Tommy|Jens|Sven|Christer|Oscar|Viktor|Leif|Lennart|Linus|Adam|Robin|Jörgen|Roger|Filip|Dan|Olle|Pontus|Oskar|Victor|Staffan|Pär|Richard|Jonathan|Claes|Axel|Markus|Torbjörn|Rasmus|Jakob|Gustaf|Niclas|Petter|Åke|Jacob|Kjell|Johannes|Rolf|Rickard|Mathias|Joel|William|Christoffer|Samuel|Max|Kent|Jimmy|Kristian|Oliver|Tony|Dennis|Arne|Albin|Elias|Kristoffer|Gabriel|Paul|Klas|Roland|Ingemar|Hampus|Lukas|Bertil|Ludvig|Jon|Kalle|Tom|Christopher|Kim|Philip|Isak|Nicklas|Joachim|Kenneth|Hugo|Lasse|Rikard|Pelle|Patrick|Benjamin|Leo|Felix|Urban|Mårten|Sten|Måns|Kevin|Olov|Lucas|Tim|Pierre|Svante|Morgan|Sören|Peder|André|Conny|Krister|Glenn|Ingvar|Torsten|Hannes|Jonatan';
export const FAMILY: { all?: string; women?: string; men?: string } = { all: 'Andersson|Johansson|Nilsson|Karlsson|Larsson|Olsson|Persson|Svensson|Pettersson|Carlsson|Gustafsson|Jonsson|Hansson|Bengtsson|Jansson|Lindström|Lindberg|Jönsson|Bergström|Lundberg|Magnusson|Lindgren|Forsberg|Samuelsson|Berglund|Danielsson|Berg|Lundgren|Olofsson|Bergman|Sjöberg|Gustavsson|Petersson|Lindqvist|Eklund|Holmberg|Nyberg|Söderberg|Holm|Sandberg|Nordström|Fredriksson|Sandström|Engström|Wallin|Lundström|Mattsson|Nordin|Nyström|Henriksson|Lind|Ekman|Lundin|Lundqvist|Ericsson|Axelsson|Gunnarsson|Wikström|Falk|Åberg|Sundberg|Sundström|Håkansson|Björk|Möller|Arvidsson|Ohlsson|Johnsson|Lindholm|Fransson|Dahlberg|Jakobsson|Öberg|Strömberg|Berggren|Norberg|Sjögren|Blomqvist|Åström|Johnson|Söderström|Hermansson|Hallberg|Dahl|Ericson|Björklund|Jacobsson|Friberg|Holmgren|Hellström|Mårtensson|Stenberg|Jensen|Hedlund|Isaksson|Krantz|Eliasson|Nyman|Borg|Wiklund|Lindh|Rosén|Blom|Höglund|Strand|Dahlström|Ottosson|Holmström|Abrahamsson|Claesson|Öhman|Grahn|Ågren|Dahlin|Högberg|Ekström|Lundh|Hansen|Östlund|Göransson|Malmberg|Sundin|Edlund|Månsson|Nygren|Hedin|Malm|Bergqvist|Skoglund|Molin|Åkesson|Ekberg|Dahlgren|Björkman|Hedberg|Söderlund|Ström|Melin|Westman|Sjöström|Erlandsson|Franzén|Ljung|Löfgren|Lindblom|Ek|Marklund|Ivarsson|Bäckström|Lund' };
/** Very well-known people's names these lists can form, as keys (no accents, no
 *  capitals): a roll that lands on one rolls again (Wikidata, CC0; section 16.3). */
export const FAMOUS = 'anita ekberg|astrid lindgren|bjorn borg|goran persson|hans jensen|ingrid bergman|jenny lind|johannes jensen|leif ericson|leif ericsson|magdalena andersson|markus persson|paul berg|peter falk|philip johnson|samuel johnson|tove jansson';
