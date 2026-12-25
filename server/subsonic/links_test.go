package subsonic

import (
	"os"
	"path/filepath"

	"github.com/navidrome/navidrome/conf"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

var _ = Describe("SongLinks", func() {
	var dir string

	writeFile := func(id, body string) {
		path := filepath.Join(dir, "links", id+".json")
		Expect(os.MkdirAll(filepath.Dir(path), 0755)).To(Succeed())
		Expect(os.WriteFile(path, []byte(body), 0600)).To(Succeed())
	}

	BeforeEach(func() {
		dir = GinkgoT().TempDir()
		conf.Update(func(c *conf.Options) { c.DataFolder = conf.NewDir(dir) })
		songLinksStore.drop()
	})
	AfterEach(func() { songLinksStore.drop() })

	It("mirrors both labels to the other end's file", func() {
		link := songLink{A: "s1", B: "s2", Kind: "version", Label: "Battle Edit", ReverseLabel: "Original", Crossfade: true, OffsetMs: 125.5}
		Expect(WriteSongLinks("s1", []songLink{link})).To(Succeed())

		for _, id := range []string{"s1", "s2"} {
			out := ReadSongLinks([]string{id})
			Expect(out[id]).To(Equal([]songLink{link}))
		}
	})

	It("keeps an independently realigned mirror when deleting a link", func() {
		writeFile("s1", `{"links":[{"a":"s1","b":"s2","kind":"version","crossfade":true,"offsetMs":125.5}]}`)
		writeFile("s2", `{"links":[{"a":"s1","b":"s2","kind":"version","crossfade":true,"offsetMs":-30}]}`)
		Expect(WriteSongLinks("s1", nil)).To(Succeed())
		Expect(ReadSongLinks([]string{"s2"})["s2"]).To(HaveLen(1))
	})

	It("keeps a mirrored link whose labels diverged after an external edit", func() {
		writeFile("s1", `{"links":[{"a":"s1","b":"s2","kind":"version","label":"Battle Edit","reverseLabel":"Original"}]}`)
		writeFile("s2", `{"links":[{"a":"s1","b":"s2","kind":"version","label":"Battle Edit","reverseLabel":"Radio Edit"}]}`)

		Expect(WriteSongLinks("s1", nil)).To(Succeed())

		Expect(ReadSongLinks([]string{"s2"})["s2"]).To(Equal([]songLink{
			{A: "s1", B: "s2", Kind: "version", Label: "Battle Edit", ReverseLabel: "Radio Edit"},
		}))
	})
})
