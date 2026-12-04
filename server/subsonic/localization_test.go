package subsonic

import (
	"os"
	"path/filepath"

	"github.com/navidrome/navidrome/conf"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
)

var _ = Describe("ReadLocalizations", func() {
	BeforeEach(func() {
		dir := GinkgoT().TempDir()
		conf.Update(func(c *conf.Options) { c.DataFolder = conf.NewDir(dir) })
		write := func(rel, body string) {
			path := filepath.Join(dir, "localization", rel)
			Expect(os.MkdirAll(filepath.Dir(path), 0755)).To(Succeed())
			Expect(os.WriteFile(path, []byte(body), 0600)).To(Succeed())
		}
		write(filepath.Join("ja", "songs", "s1.json"), `{"title":"歌","artist":"歌手"}`)
		write(filepath.Join("ja", "songs", "s2.json"), `{"title":"二番"}`)
		write(filepath.Join("ja", "albums", "al1.json"), `{"name":"アルバム"}`)
		localization.drop("ja")
	})

	It("answers the overrides of the requested ids only", func() {
		out, err := ReadLocalizations("ja", "songs", []string{"s1", "s3", "s2"})
		Expect(err).NotTo(HaveOccurred())
		Expect(out).To(HaveLen(2))
		Expect(out["s1"]).To(Equal(map[string]string{"title": "歌", "artist": "歌手"}))
		Expect(out["s2"]).To(Equal(map[string]string{"title": "二番"}))
	})

	It("keeps kinds apart", func() {
		out, err := ReadLocalizations("ja", "albums", []string{"s1", "al1"})
		Expect(err).NotTo(HaveOccurred())
		Expect(out).To(HaveLen(1))
		Expect(out["al1"]).To(Equal(map[string]string{"name": "アルバム"}))
	})

	It("rejects a missing lang or an unknown kind", func() {
		_, err := ReadLocalizations("", "songs", []string{"s1"})
		Expect(err).To(HaveOccurred())
		_, err = ReadLocalizations("ja", "playlists", []string{"s1"})
		Expect(err).To(HaveOccurred())
	})

	It("localizeJSON rewrites a song's album name from the album's overrides", func() {
		body := []byte(`{"subsonic-response":{"playlist":{"entry":[{"id":"s1","title":"Song","albumId":"al1","album":"Original","artist":"A"}]}}}`)
		out := string(localizeJSON(body, "ja"))
		Expect(out).To(ContainSubstring(`"album":"アルバム"`))
	})
})
