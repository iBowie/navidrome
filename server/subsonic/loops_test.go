package subsonic

import (
	"github.com/navidrome/navidrome/conf"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

var _ = Describe("SongLoops", func() {
	BeforeEach(func() {
		conf.Update(func(c *conf.Options) { c.DataFolder = conf.NewDir(GinkgoT().TempDir()) })
		songLoopsStore.drop()
	})
	AfterEach(func() { songLoopsStore.drop() })

	It("stores named regions and their ratings per song", func() {
		rating := 87.5
		loops := []songLoop{{Name: "Battle", Start: 12.5, End: 48, Rating: &rating}}
		Expect(WriteSongLoops("song", loops)).To(Succeed())
		Expect(ReadSongLoops([]string{"song"})["song"]).To(Equal(loops))
	})

	It("rejects reversed and unnamed regions", func() {
		Expect(WriteSongLoops("song", []songLoop{{Name: "Bad", Start: 10, End: 10}})).NotTo(Succeed())
		Expect(WriteSongLoops("song", []songLoop{{Start: 1, End: 2}})).NotTo(Succeed())
		Expect(ReadSongLoops([]string{"song"})).To(BeEmpty())
	})

	It("removes the song's entry when its last region is deleted", func() {
		Expect(WriteSongLoops("song", []songLoop{{Name: "Main", Start: 1, End: 2}})).To(Succeed())
		Expect(WriteSongLoops("song", nil)).To(Succeed())
		Expect(ReadSongLoops([]string{"song"})).To(BeEmpty())
	})
})
