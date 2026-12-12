"""File Word FITTIZI generati nei test (mai dati reali): imitano l'impaginazione tipica di un ricettario privato."""

import io

from docx import Document
from docx.oxml import parse_xml
from docx.shared import Cm
from PIL import Image

_NS = (
    'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
    'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" '
    'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" '
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
    'xmlns:v="urn:schemas-microsoft-com:vml"'
)


def png(size=(640, 480), color=(200, 120, 60)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, "PNG")
    return buf.getvalue()


def add_wordart_title(document, text: str) -> None:
    """Titolo in una casella di testo (WordArt), con contenuto doppio Choice/Fallback come scrive Word."""
    inner = f"<w:txbxContent><w:p><w:r><w:t>{text}</w:t></w:r></w:p></w:txbxContent>"
    xml = (
        f"<w:p {_NS}><w:r><mc:AlternateContent>"
        '<mc:Choice Requires="wps"><w:drawing><wp:anchor><a:graphic><a:graphicData '
        'uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">'
        f"<wps:wsp><wps:txbx>{inner}</wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice>"
        f"<mc:Fallback><w:pict><v:shape><v:textbox>{inner}</v:textbox></v:shape></w:pict></mc:Fallback>"
        "</mc:AlternateContent></w:r></w:p>"
    )
    anchor = document.add_paragraph()  # segnaposto: inserisce il nuovo paragrafo prima di sectPr
    anchor._p.addprevious(parse_xml(xml))
    anchor._p.getparent().remove(anchor._p)


def add_picture(document) -> None:
    document.add_picture(io.BytesIO(png()), width=Cm(8))


def freeform_docx() -> bytes:
    """Due ricette scritte «a mano»: titolo WordArt, righe «Gr 250 di …», un gruppo «Per la crema:», note, immagine."""
    d = Document()
    add_wordart_title(d, "TORTA DI PROVA")
    d.add_paragraph("Dose per 8 persone")
    for line in [
        "Gr 250 di farina",
        "Gr 150 di zucchero",
        "N° 3 uova intere",
        "½ bustina di lievito (8 gr circa)",
        "La scorza di ½ limone",
        "Un pizzico di sale",
        "Per la crema:",
        "Lt 0,5 di latte",
        "Gr 100 di zucchero",
        "Kg. 0,1 di cioccolato fondente",
    ]:
        d.add_paragraph(line)
    d.add_paragraph("")
    d.add_paragraph("Montare le uova con lo zucchero fino a ottenere un composto chiaro.")
    d.add_paragraph("Unire la farina setacciata e il lievito, versare in uno stampo e cuocere a 180 gradi.")
    d.add_paragraph("Per la crema scaldare il latte, unire lo zucchero e il cioccolato.")
    add_picture(d)
    d.add_paragraph("Note: si conserva due giorni in frigorifero.")
    d.add_page_break()
    add_wordart_title(d, "INSALATA DI PROVA")
    d.add_paragraph("Per 4 persone")
    for line in ["Gr 200 di rucola", "Gr 80 di parmigiano", "Olio extravergine q.b."]:
        d.add_paragraph(line)
    d.add_paragraph("Condire e servire subito.")
    buf = io.BytesIO()
    d.save(buf)
    return buf.getvalue()
