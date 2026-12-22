"""Render an interview report as a PDF (ReportLab)."""

import io
from xml.sax.saxutils import escape


def generate_pdf_report(report_data: dict) -> bytes:
    """Generate a PDF report from the report data using ReportLab."""
    from reportlab.lib.pagesizes import letter
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units import inch
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_CENTER
    
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(buffer, pagesize=letter, topMargin=0.5*inch, bottomMargin=0.5*inch)
    story = []
    styles = getSampleStyleSheet()
    
    # Brand colors
    BRAND_PRIMARY = colors.HexColor('#37322F')
    BRAND_WARM_MID = colors.HexColor('#6B5E58')
    BRAND_TABLE_HEADER = colors.HexColor('#EDE9E4')
    BRAND_ALT_ROW = colors.HexColor('#F7F5F3')
    BRAND_GRID = colors.HexColor('#D9D3CC')

    # Custom styles
    title_style = ParagraphStyle(
        'CustomTitle',
        parent=styles['Heading1'],
        fontSize=24,
        textColor=BRAND_PRIMARY,
        spaceAfter=30,
        alignment=TA_CENTER,
    )

    heading_style = ParagraphStyle(
        'CustomHeading',
        parent=styles['Heading2'],
        fontSize=16,
        textColor=BRAND_PRIMARY,
        spaceAfter=12,
        spaceBefore=20,
    )

    subheading_style = ParagraphStyle(
        'CustomSubHeading',
        parent=styles['Heading3'],
        fontSize=13,
        textColor=BRAND_WARM_MID,
        spaceAfter=8,
        spaceBefore=12,
    )

    body_style = ParagraphStyle(
        'CustomBody',
        parent=styles['BodyText'],
        fontSize=10,
        textColor=BRAND_PRIMARY,
        spaceAfter=6,
    )

    # Brand header strip
    brand_data = [["BODHI", "AI Mock Interview Platform"]]
    brand_table = Table(brand_data, colWidths=[2*inch, 4.5*inch])
    brand_table.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), BRAND_PRIMARY),
        ('FONTNAME', (0, 0), (0, 0), 'Helvetica-Bold'),
        ('FONTNAME', (1, 0), (1, 0), 'Helvetica'),
        ('FONTSIZE', (0, 0), (0, 0), 14),
        ('FONTSIZE', (1, 0), (1, 0), 10),
        ('TEXTCOLOR', (0, 0), (-1, -1), colors.white),
        ('ALIGN', (0, 0), (0, 0), 'LEFT'),
        ('ALIGN', (1, 0), (1, 0), 'RIGHT'),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('TOPPADDING', (0, 0), (-1, -1), 10),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 10),
        ('LEFTPADDING', (0, 0), (0, 0), 14),
        ('RIGHTPADDING', (1, 0), (1, 0), 14),
    ]))
    story.append(brand_table)
    story.append(Spacer(1, 0.2*inch))

    # Title
    story.append(Paragraph("Interview Performance Report", title_style))
    story.append(Spacer(1, 0.2*inch))
    
    # Session Info
    session_info = report_data.get("session_info", {})
    if session_info:
        info_data = [
            ["Candidate:", session_info.get("candidate_name", "N/A")],
            ["Company:", (c if (c := session_info.get("target_company")) != "General" else None) or "Not specified"],
            ["Role:", session_info.get("target_role", "N/A")],
            ["Session ID:", session_info.get("session_id", "N/A")],
        ]
        info_table = Table(info_data, colWidths=[1.5*inch, 4.5*inch])
        info_table.setStyle(TableStyle([
            ('FONTNAME', (0, 0), (0, -1), 'Helvetica-Bold'),
            ('FONTNAME', (1, 0), (1, -1), 'Helvetica'),
            ('FONTSIZE', (0, 0), (-1, -1), 10),
            ('TEXTCOLOR', (0, 0), (0, -1), BRAND_WARM_MID),
            ('TEXTCOLOR', (1, 0), (1, -1), BRAND_PRIMARY),
            ('VALIGN', (0, 0), (-1, -1), 'TOP'),
            ('BOTTOMPADDING', (0, 0), (-1, -1), 6),
        ]))
        story.append(info_table)
        story.append(Spacer(1, 0.3*inch))
    
    # Overall Score
    story.append(Paragraph("Overall Performance", heading_style))
    overall_grade = report_data.get("overall_grade", "N/A")
    overall_score = report_data.get("overall_score_pct", 0)
    
    grade_color = colors.green if overall_score >= 70 else colors.orange if overall_score >= 50 else colors.red
    
    score_data = [
        ["Grade", "Score", "Questions"],
        [overall_grade, f"{overall_score}%", str(report_data.get("total_questions", 0))],
    ]
    score_table = Table(score_data, colWidths=[2*inch, 2*inch, 2*inch])
    score_table.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), BRAND_TABLE_HEADER),
        ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
        ('FONTSIZE', (0, 0), (-1, 0), 11),
        ('TEXTCOLOR', (0, 0), (-1, 0), BRAND_PRIMARY),
        ('FONTNAME', (0, 1), (-1, 1), 'Helvetica-Bold'),
        ('FONTSIZE', (0, 1), (-1, 1), 14),
        ('TEXTCOLOR', (0, 1), (0, 1), grade_color),
        ('ALIGN', (0, 0), (-1, -1), 'CENTER'),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('GRID', (0, 0), (-1, -1), 1, BRAND_GRID),
        ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white]),
        ('TOPPADDING', (0, 0), (-1, -1), 10),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 10),
    ]))
    story.append(score_table)
    story.append(Spacer(1, 0.2*inch))
    
    # Hiring Recommendation
    recommendation = report_data.get("hiring_recommendation", "")
    if recommendation:
        story.append(Paragraph(f"<b>Recommendation:</b> {escape(str(recommendation))}", body_style))
        story.append(Spacer(1, 0.2*inch))
    
    # Phase Breakdown
    phase_breakdown = report_data.get("phase_breakdown", {})
    if phase_breakdown:
        story.append(Paragraph("Phase-wise Performance", heading_style))
        
        phase_data = [["Phase", "Grade", "Score", "Questions"]]
        for phase, data in phase_breakdown.items():
            phase_data.append([
                phase.capitalize(),
                data.get("grade", "N/A"),
                f"{data.get('score_pct', 0)}%",
                str(data.get("questions_asked", 0)),
            ])
        
        phase_table = Table(phase_data, colWidths=[1.5*inch, 1.5*inch, 1.5*inch, 1.5*inch])
        phase_table.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, 0), BRAND_TABLE_HEADER),
            ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
            ('TEXTCOLOR', (0, 0), (-1, 0), BRAND_PRIMARY),
            ('FONTSIZE', (0, 0), (-1, -1), 10),
            ('ALIGN', (0, 0), (-1, -1), 'CENTER'),
            ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
            ('GRID', (0, 0), (-1, -1), 1, BRAND_GRID),
            ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, BRAND_ALT_ROW]),
            ('TOPPADDING', (0, 0), (-1, -1), 8),
            ('BOTTOMPADDING', (0, 0), (-1, -1), 8),
        ]))
        story.append(phase_table)
        story.append(Spacer(1, 0.2*inch))
    
    # Strengths and Improvements
    strengths = report_data.get("top_strengths", [])
    improvements = report_data.get("top_improvements", [])
    
    if strengths:
        story.append(Paragraph("Key Strengths", subheading_style))
        for strength in strengths:
            story.append(Paragraph(f"• {escape(str(strength))}", body_style))
        story.append(Spacer(1, 0.15*inch))
    
    if improvements:
        story.append(Paragraph("Areas for Improvement", subheading_style))
        for improvement in improvements:
            story.append(Paragraph(f"• {escape(str(improvement))}", body_style))
        story.append(Spacer(1, 0.2*inch))
    
    # Behavioral Analysis
    behavioral = report_data.get("behavioral_summary", {})
    if behavioral and behavioral.get("total_data_points", 0) > 0:
        story.append(Paragraph("Behavioral Analysis", heading_style))
        
        behavioral_data = [
            ["Metric", "Value"],
            # Typed answers have no pace, fillers or vocal confidence to measure.
            *([
                ["Avg Confidence Score", f"{behavioral.get('avg_confidence_score', 0)}/100"],
                ["Avg Speaking Rate", f"{behavioral.get('avg_speaking_rate', 0)} wpm"],
                ["Avg Filler Rate", f"{behavioral.get('avg_filler_rate', 0)}%"],
            ] if behavioral.get("avg_speaking_rate") else []),
            ["Dominant Emotion", behavioral.get("dominant_emotion", "N/A").capitalize()],
            ["Dominant Sentiment", behavioral.get("dominant_sentiment", "N/A").capitalize()],
            ["Posture Issues", str(behavioral.get("posture_issues", 0))],
            ["Gaze Issues", str(behavioral.get("gaze_issues", 0))],
        ]
        
        behavioral_table = Table(behavioral_data, colWidths=[3*inch, 3*inch])
        behavioral_table.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, 0), BRAND_TABLE_HEADER),
            ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
            ('TEXTCOLOR', (0, 0), (-1, 0), BRAND_PRIMARY),
            ('FONTSIZE', (0, 0), (-1, -1), 10),
            ('ALIGN', (0, 0), (0, -1), 'LEFT'),
            ('ALIGN', (1, 0), (1, -1), 'RIGHT'),
            ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
            ('GRID', (0, 0), (-1, -1), 1, BRAND_GRID),
            ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, BRAND_ALT_ROW]),
            ('TOPPADDING', (0, 0), (-1, -1), 8),
            ('BOTTOMPADDING', (0, 0), (-1, -1), 8),
        ]))
        story.append(behavioral_table)
        story.append(Spacer(1, 0.2*inch))
    
    # Proctoring Summary
    proctoring = report_data.get("proctoring_summary", {})
    if proctoring and proctoring.get("total_violations", 0) > 0:
        story.append(Paragraph("Proctoring Summary", heading_style))
        
        flagged_text = "Yes" if proctoring.get("session_flagged") else "No"
        flagged_color = colors.red if proctoring.get("session_flagged") else colors.green
        
        proctoring_data = [
            ["Metric", "Count"],
            ["Total Violations", str(proctoring.get("total_violations", 0))],
            ["High Severity", str(proctoring.get("high_severity_count", 0))],
            ["Medium Severity", str(proctoring.get("medium_severity_count", 0))],
            ["Low Severity", str(proctoring.get("low_severity_count", 0))],
            ["Session Flagged", flagged_text],
        ]
        
        proctoring_table = Table(proctoring_data, colWidths=[3*inch, 3*inch])
        proctoring_table.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, 0), BRAND_TABLE_HEADER),
            ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
            ('TEXTCOLOR', (0, 0), (-1, 0), BRAND_PRIMARY),
            ('FONTSIZE', (0, 0), (-1, -1), 10),
            ('ALIGN', (0, 0), (0, -1), 'LEFT'),
            ('ALIGN', (1, 0), (1, -1), 'RIGHT'),
            ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
            ('GRID', (0, 0), (-1, -1), 1, BRAND_GRID),
            ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, BRAND_ALT_ROW]),
            ('TEXTCOLOR', (1, 5), (1, 5), flagged_color),
            ('FONTNAME', (1, 5), (1, 5), 'Helvetica-Bold'),
            ('TOPPADDING', (0, 0), (-1, -1), 8),
            ('BOTTOMPADDING', (0, 0), (-1, -1), 8),
        ]))
        story.append(proctoring_table)
        story.append(Spacer(1, 0.2*inch))
    
    # Cross-section Insights
    insights = report_data.get("cross_section_insights", [])
    if insights:
        story.append(Paragraph("Cross-section Insights", subheading_style))
        for insight in insights:
            story.append(Paragraph(f"• {escape(str(insight))}", body_style))
    
    # Company-specific metrics
    custom = report_data.get("custom_metric_scores") or {}
    if custom:
        story.append(Paragraph("Company Metrics", subheading_style))
        for name, assessment in custom.items():
            story.append(Paragraph(
                f"<b>{escape(str(name))}:</b> {escape(str(assessment))}", body_style
            ))

    # Build PDF
    doc.build(story)
    pdf_bytes = buffer.getvalue()
    buffer.close()
    
    return pdf_bytes
