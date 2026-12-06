// Package listing is what's playing as the site shows it, and which reports apply to it.
// Specification: docs/report-algorithm.md, *Which reports apply*.
package listing

import (
	"errors"
	"math"
	"regexp"
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

// Kind is a movie or a show, as the site shows it.
type Kind string

const (
	KindMovie Kind = "movie"
	KindShow  Kind = "show"
)

// Listing is what's playing as the site shows it: the platform, the kind, the title, the season and
// episode for a show (nil for a movie), and the episode's own title ("" when unknown or generic).
// Titles are normalized.
type Listing struct {
	Platform     string
	Kind         Kind
	Title        string
	Season       *int
	Episode      *int
	EpisodeTitle string
}

// The same list as the extension's PLATFORM_NAMES (src/model.ts) and the website's share page (src/share.ts).
// Nothing links them: add a platform to all three.
var validPlatforms = map[string]bool{
	"primevideo":    true,
	"netflix":       true,
	"hbomax":        true,
	"paramountplus": true,
	"disneyplus":    true,
	"crunchyroll":   true,
	"appletv":       true,
}

// New builds a listing with both titles normalized, or says why it isn't one.
func New(platform string, kind Kind, title string, season, episode *int, episodeTitle string) (Listing, error) {
	l := Listing{
		Platform:     platform,
		Kind:         kind,
		Title:        NormalizeTitle(title),
		Season:       season,
		Episode:      episode,
		EpisodeTitle: NormalizeEpisodeTitle(episodeTitle),
	}
	if err := l.validate(); err != nil {
		return Listing{}, err
	}
	return l, nil
}

const maxTitleBytes = 300

func (l Listing) validate() error {
	if !validPlatforms[l.Platform] {
		return errors.New("Invalid platform")
	}
	if l.Kind != KindMovie && l.Kind != KindShow {
		return errors.New("Invalid kind")
	}
	if l.Title == "" || len(l.Title) > maxTitleBytes {
		return errors.New("Invalid title")
	}
	if len(l.EpisodeTitle) > maxTitleBytes {
		return errors.New("Invalid episode title")
	}
	// Positive, and within the database's INTEGER (beyond it a save fails as a server error).
	inRange := func(n *int) bool { return n == nil || (*n >= 1 && *n <= math.MaxInt32) }
	if !inRange(l.Season) {
		return errors.New("Invalid season")
	}
	if !inRange(l.Episode) {
		return errors.New("Invalid episode")
	}
	episodic := l.Season != nil || l.Episode != nil || l.EpisodeTitle != ""
	if l.Kind == KindShow && (l.Season == nil || l.Episode == nil) {
		return errors.New("Season and episode are required for a show")
	}
	if l.Kind == KindMovie && episodic {
		return errors.New("A movie has no season, episode or episode title")
	}
	return nil
}

// How titles are compared: lowercase letters (with their marks, so Thai and Hindi words stay whole) and numbers of
// any script, one space between words. Composed first (NFC), so an accent written as its own mark matches. Superscripts and
// Roman numerals count as numbers, so "Alien³" is never "Alien" (at worst a miss against "Alien 3", never another film).
func NormalizeTitle(title string) string {
	var b strings.Builder
	gap := false
	for _, r := range strings.ToLower(norm.NFC.String(title)) {
		if !unicode.IsLetter(r) && !unicode.IsMark(r) && !unicode.IsNumber(r) {
			gap = true
			continue
		}
		if gap && b.Len() > 0 {
			b.WriteByte(' ')
		}
		b.WriteRune(r)
		gap = false
	}
	return b.String()
}

// The word for an episode (or a part or chapter) in the languages the sites serve, as NormalizeTitle leaves it.
var episodeWords = []string{
	"episode", "ep", "e", "chapter", "ch", "part", "pt", // English
	"épisode", "chapitre", "partie", // French
	"episodio", "episódio", "capítulo", "cap", "parte", "puntata", "capitolo", // Spanish, Portuguese, Italian
	"folge", "teil", "kapitel", "aflevering", "deel", "hoofdstuk", // German, Dutch
	"avsnitt", "afsnit", "del", "kapittel", "jakso", "osa", "luku", // Swedish, Danish, Norwegian, Finnish
	"odcinek", "część", "rozdział", "díl", "epizoda", "část", "kapitola", "diel", "epizóda", "časť", // Polish, Czech, Slovak
	"rész", "epizód", "fejezet", "episodul", "episod", "partea", "capitolul", "dio", "deo", // Hungarian, Romanian, Croatian, Serbian
	"bölüm", "kısım", // Turkish
	"серия", "серія", "эпизод", "епізод", "епизод", "часть", "частина", "част", "глава", // Russian, Ukrainian, Bulgarian
	"επεισόδιο", "επεισοδιο", "μέρος", "κεφάλαιο", // Greek
	"פרק", "الحلقة", "حلقة", "الجزء", "قسمت", // Hebrew, Arabic, Persian
	"एपिसोड", "भाग", "कड़ी", "ตอนที่", "ตอน", "tập", // Hindi, Thai, Vietnamese
	"bagian", "bahagian", "kabanata", "エピソード", "에피소드", // Indonesian, Malay, Tagalog, Japanese, Korean
}

// The word for a season, for "Season 1, Episode 3" and "S1E3".
var seasonWords = []string{
	"season", "s", "t", "saison", "staffel", "temporada", "stagione", "seizoen", "sezon", "säsong", "sesong", "sæson",
	"kausi", "sezóna", "évad", "sezonul", "сезон", "σεζόν", "עונה", "الموسم", "mùa", "ซีซั่น", "시즌", "シーズン",
}

// A title that is only the episode's number, as the sites write it: "Episode 3", "3. rész", "Season 1, Episode 3",
// "S1E3", "1x03", "第3話", "3화". Matched after NormalizeTitle; erring towards generic only ever keeps a show's reports
// on their own site. extension/src/share/link.ts has the same rule; both are tested on
// cmd/api/testdata/episode-titles.json.
var genericEpisodeTitle = func() *regexp.Regexp {
	episode, season := strings.Join(episodeWords, "|"), strings.Join(seasonWords, "|")
	return regexp.MustCompile(`^(?:(?:` + episode + `) ?)?\p{Nd}+$` + // "Episode 3", "E3", "3"
		`|^\p{Nd}+ ?(?:` + episode + `)$` + // "3. rész"
		`|^(?:` + season + `) ?\p{Nd}+ ?(?:` + episode + `) ?\p{Nd}+$` + // "Season 1, Episode 3", "S1E3"
		`|^\p{Nd}+x\p{Nd}+$` + // "1x03"
		`|^(?:第\p{Nd}+季 ?)?第?\p{Nd}+[話话回集]$|^제?\p{Nd}+ ?[화회]$`) // "第1季第3集", "3話", "제3화"
}()

// Episode titles are compared like titles, but a generic one counts as none: across sites it would
// agree on differently numbered episodes.
func NormalizeEpisodeTitle(title string) string {
	normalized := NormalizeTitle(title)
	if genericEpisodeTitle.MatchString(normalized) {
		return ""
	}
	return normalized
}

func sameNumber(a, b *int) bool {
	return (a == nil && b == nil) || (a != nil && b != nil && *a == *b)
}

// Applies tells whether a report filed under `filed` counts for `viewing`: the same kind, title,
// season and episode. On the same site, episode titles must agree where both are known. On another
// site a show also needs a real episode title on both sides that agrees: sites number episodes
// differently, so the numbers alone could match a different episode (a miss, never a wrong episode).
func Applies(filed, viewing Listing) bool {
	if filed.Kind != viewing.Kind || filed.Title != viewing.Title || !sameNumber(filed.Season, viewing.Season) || !sameNumber(filed.Episode, viewing.Episode) {
		return false
	}
	if filed.Platform == viewing.Platform {
		return filed.EpisodeTitle == "" || viewing.EpisodeTitle == "" || filed.EpisodeTitle == viewing.EpisodeTitle
	}
	return viewing.Kind == KindMovie || (filed.EpisodeTitle != "" && filed.EpisodeTitle == viewing.EpisodeTitle)
}
