package listing

import (
	"encoding/json"
	"math"
	"os"
	"reflect"
	"strings"
	"testing"
)

func ptr(n int) *int { return &n }

func TestNormalizeTitle(t *testing.T) {
	cases := map[string]string{
		"STEEL BALL RUN JoJo's Bizarre Adventure": "steel ball run jojo s bizarre adventure",
		"JoJo’s  Bizarre — Adventure!":            "jojo s bizarre adventure",
		"Dune: Part Two":                          "dune part two",
		"第3話":                                     "第3話",
		"Alien³":                                  "alien³",
		"Rocky Ⅱ":                                 "rocky ⅱ",
		"ΟΔΥΣΣΕΥΣ":                                "οδυσσευσ",
		"İstanbul":                                "istanbul",
		"Poke\u0301mon":                           "pokémon",
		"ตอนที่ 3":                                "ตอนที่ 3",
		"  ":                                      "",
	}
	for in, want := range cases {
		if got := NormalizeTitle(in); got != want {
			t.Errorf("NormalizeTitle(%q) = %q, want %q", in, got, want)
		}
	}
}

// The examples both halves' rule is tested on (the extension's in tests/share/link.test.ts).
func TestNormalizeEpisodeTitle(t *testing.T) {
	var examples struct{ Generic, Real []string }
	data, err := os.ReadFile("../../cmd/api/testdata/episode-titles.json")
	if err == nil {
		err = json.Unmarshal(data, &examples)
	}
	if err != nil {
		t.Fatal(err)
	}
	for _, title := range examples.Generic {
		if got := NormalizeEpisodeTitle(title); got != "" {
			t.Errorf("NormalizeEpisodeTitle(%q) = %q, want none: it's generic", title, got)
		}
	}
	for _, title := range examples.Real {
		if got := NormalizeEpisodeTitle(title); got == "" || got != NormalizeTitle(title) {
			t.Errorf("NormalizeEpisodeTitle(%q) = %q, want it kept", title, got)
		}
	}
}

func TestNew(t *testing.T) {
	show, movie := KindShow, KindMovie
	type args struct {
		platform        string
		kind            Kind
		title           string
		season, episode *int
		episodeTitle    string
	}
	cases := []struct {
		name string
		args args
		err  string // substring; empty = valid
	}{
		{"show", args{"netflix", show, "Show", ptr(1), ptr(3), "Pilot"}, ""},
		{"show without episode title", args{"netflix", show, "Show", ptr(1), ptr(3), ""}, ""},
		{"movie", args{"netflix", movie, "Dune", nil, nil, ""}, ""},
		{"unknown platform", args{"youtube", show, "Show", ptr(1), ptr(3), ""}, "platform"},
		{"season 0", args{"netflix", show, "Show", ptr(0), ptr(3), ""}, "season"},
		{"a negative episode", args{"netflix", show, "Show", ptr(1), ptr(-1), ""}, "episode"},
		{"a season past the database's integers", args{"netflix", show, "Show", ptr(math.MaxInt32 + 1), ptr(3), ""}, "season"},
		{"no title", args{"netflix", show, " - ", ptr(1), ptr(3), ""}, "title"},
		{"a title past the limit", args{"netflix", movie, strings.Repeat("a", 301), nil, nil, ""}, "title"},
		{"an episode title past the limit", args{"netflix", show, "Show", ptr(1), ptr(3), strings.Repeat("a", 301)}, "episode title"},
		{"show without numbers", args{"netflix", show, "Show", nil, nil, ""}, "required"},
		{"movie with an episode", args{"netflix", movie, "Dune", ptr(1), ptr(1), ""}, "movie"},
		{"unknown kind", args{"netflix", "tv", "Show", nil, nil, ""}, "kind"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := c.args
			_, err := New(a.platform, a.kind, a.title, a.season, a.episode, a.episodeTitle)
			if c.err == "" && err != nil {
				t.Fatalf("unexpected error %v", err)
			}
			if c.err != "" && (err == nil || !strings.Contains(err.Error(), c.err)) {
				t.Fatalf("got %v, want an error containing %q", err, c.err)
			}
		})
	}
}

// Which reports apply: the listing as the site shows it. Same site: numbers, with episode titles agreeing
// where both are known. Another site: a show also needs real episode titles on both sides.
func TestApplies(t *testing.T) {
	episode := func(platform, title string, season, number int, episodeTitle string) Listing {
		return Listing{Platform: platform, Kind: KindShow, Title: title, Season: ptr(season), Episode: ptr(number), EpisodeTitle: episodeTitle}
	}
	film := func(platform, title string) Listing {
		return Listing{Platform: platform, Kind: KindMovie, Title: title}
	}
	sbr, jojo := "steel ball run jojo s bizarre adventure", "jojo s bizarre adventure"
	filed := []struct {
		name    string
		listing Listing
	}{
		{"netflix-titled", episode("netflix", sbr, 1, 3, "the desert born outlaws")},
		{"netflix-untitled", episode("netflix", sbr, 1, 3, "")},
		{"hbo-untitled", episode("hbomax", sbr, 1, 3, "")},
		{"prime-titled", episode("primevideo", sbr, 1, 3, "the desert born outlaws")},
		{"prime-other-episode", episode("primevideo", sbr, 1, 3, "bushwhacked")},
		{"netflix-e4", episode("netflix", sbr, 1, 4, "the devil s palm")},
		{"phantom-blood", episode("netflix", jojo, 1, 3, "ripple")},
		{"movie-netflix", film("netflix", "dune part two")},
		{"movie-prime", film("primevideo", "dune part two")},
		{"show-named-like-movie", episode("netflix", "dune part two", 1, 1, "")},
	}
	cases := []struct {
		name    string
		viewing Listing
		want    []string
	}{
		// Netflix, titled: its own site's reports (an untitled one agrees), and another site's only when
		// its title is known and the same.
		{"titled on netflix", episode("netflix", sbr, 1, 3, "the desert born outlaws"), []string{"netflix-titled", "netflix-untitled", "prime-titled"}},
		// HBO, untitled: only HBO's own; another site could number this episode differently.
		{"untitled on hbo", episode("hbomax", sbr, 1, 3, ""), []string{"hbo-untitled"}},
		// Another show on the same site, numbered the same: only its own reports.
		{"another show, same numbers", episode("netflix", jojo, 1, 3, ""), []string{"phantom-blood"}},
		// Movies share across sites; a show of the same name never applies.
		{"movie", film("primevideo", "dune part two"), []string{"movie-netflix", "movie-prime"}},
	}
	for _, c := range cases {
		got := []string{}
		for _, f := range filed {
			if Applies(f.listing, c.viewing) {
				got = append(got, f.name)
			}
		}
		if !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: got %v, want %v", c.name, got, c.want)
		}
	}
}
